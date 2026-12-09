// lib/desk-core/audit.mjs: Tamper-evident, SHA-256 hash-chained audit ledger stored in
// Firestore `audit_events` + `audit_checkpoints` (with optional GCS compliance exports).

import { createHash, randomBytes } from 'node:crypto';
import { ConflictError } from './firestore.mjs';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GENESIS_HASH = '0'.repeat(64);
const SENSITIVITY_RANK = Object.freeze({
  public: 0,
  internal: 1,
  confidential: 2,
  privileged_confidential: 3,
  restricted_pii: 4,
});

function encodeCrockfordTime(ms) {
  let t = Math.max(0, Math.floor(ms));
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out = CROCKFORD[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

export function newEventId(nowMs = Date.now(), randBytes = randomBytes(10)) {
  let tail = '';
  for (let i = 0; i < 16; i += 1) {
    const b = randBytes[i % randBytes.length];
    tail += CROCKFORD[(b ^ (i * 17)) & 31];
  }
  return `evt_${encodeCrockfordTime(nowMs)}${tail}`;
}

export function newTraceId() {
  return `trc_${randomBytes(12).toString('hex')}`;
}

export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function computeEventHash(prevHash, coreEvent) {
  const material = `${prevHash || GENESIS_HASH}|${canonicalJson(coreEvent)}`;
  return createHash('sha256').update(material, 'utf8').digest('hex');
}

function summarizeEvent(e) {
  const who = e.actor?.email || e.actor?.id || 'system';
  const target = e.matterNumber || e.matterId || 'system';
  const policies = Array.isArray(e.policyIds) && e.policyIds.length ? ` [policies:${e.policyIds.join(',')}]` : '';
  return `${e.timestamp} | ${e.action} | ${e.actor?.type || 'system'}:${who} | ${target}${policies} — ${e.summary || ''}`.trim();
}

export async function recordAuditEvent(
  { db, now = () => Date.now() },
  {
    traceId = newTraceId(),
    parentEventId = null,
    action,
    summary = '',
    actor = { type: 'system', id: 'system', email: 'system', authMethod: 'internal', role: 'system' },
    matterId = null,
    matterNumber = null,
    gmailMessageId = null,
    policyIds = [],
    complianceTags = [],
    sensitivity = 'internal',
    diff = null,
    meta = {},
  },
) {
  if (!action) throw new Error('recordAuditEvent: action is required');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ms = now();
    const timestamp = new Date(ms).toISOString();
    const dayKey = timestamp.slice(0, 10);
    const checkpointPath = `audit_checkpoints/${dayKey}`;
    const checkpoint = await db.read(checkpointPath);
    const prevHash = checkpoint?.headHash || GENESIS_HASH;
    const seq = (checkpoint?.seq || 0) + 1;
    const eventId = newEventId(ms + attempt);

    const coreEvent = {
      eventId,
      dayKey,
      seq,
      timestamp,
      traceId,
      parentEventId,
      action,
      summary: String(summary || '').slice(0, 500),
      actor: {
        type: actor?.type || 'system',
        id: actor?.id || 'system',
        email: actor?.email || 'system',
        authMethod: actor?.authMethod || 'internal',
        role: actor?.role || 'system',
      },
      matterId,
      matterNumber,
      gmailMessageId,
      policyIds: [...new Set((policyIds || []).filter(Boolean))].sort(),
      complianceTags: [...new Set((complianceTags || []).filter(Boolean))].sort(),
      sensitivity: sensitivity in SENSITIVITY_RANK ? sensitivity : 'internal',
      diff,
      meta,
    };

    const eventHash = computeEventHash(prevHash, coreEvent);
    const fullRecord = { ...coreEvent, prevHash, eventHash };

    try {
      const nextCheckpoint = { dayKey, seq, headHash: eventHash, lastEventId: eventId, updatedAt: timestamp };
      if (checkpoint?._updateTime) {
        await db.updateIfUnmodified(checkpointPath, nextCheckpoint, checkpoint._updateTime);
      } else {
        await db.createOnly(checkpointPath, nextCheckpoint);
      }
      await db.createOnly(`audit_events/${eventId}`, fullRecord);
      return fullRecord;
    } catch (err) {
      if (err instanceof ConflictError && attempt < 4) continue;
      throw err;
    }
  }
  throw new Error('recordAuditEvent exhausted optimistic concurrency retries');
}

export async function queryAuditEvents(
  { db },
  {
    matterId = '',
    traceId = '',
    actorType = '',
    actorEmail = '',
    actionPrefix = '',
    complianceTag = '',
    policyId = '',
    sensitivity = '',
    from = '',
    to = '',
    limit = 100,
    detail = 'compact',
  } = {},
) {
  const all = await db.listCollection('audit_events', { pageSize: 500 });
  const minRank = sensitivity && (sensitivity in SENSITIVITY_RANK) ? SENSITIVITY_RANK[sensitivity] : null;
  const filtered = all
    .filter((e) => {
      if (matterId && e.matterId !== matterId && e.matterNumber !== matterId) return false;
      if (traceId && e.traceId !== traceId) return false;
      if (actorType && e.actor?.type !== actorType) return false;
      if (actorEmail && String(e.actor?.email || '').toLowerCase() !== actorEmail.toLowerCase()) return false;
      if (actionPrefix && !String(e.action || '').startsWith(actionPrefix)) return false;
      if (complianceTag && !(e.complianceTags || []).includes(complianceTag)) return false;
      if (policyId && !(e.policyIds || []).includes(policyId)) return false;
      if (minRank !== null && (SENSITIVITY_RANK[e.sensitivity] ?? 0) < minRank) return false;
      if (from && e.timestamp < from) return false;
      if (to && e.timestamp > to) return false;
      return true;
    })
    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')) || (b.seq || 0) - (a.seq || 0));

  const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const slice = filtered.slice(0, cap);

  if (detail === 'full') return { total: filtered.length, events: slice };
  return {
    total: filtered.length,
    events: slice.map((e) => ({
      eventId: e.eventId,
      seq: e.seq,
      timestamp: e.timestamp,
      traceId: e.traceId,
      action: e.action,
      actor: `${e.actor?.type || 'system'}:${e.actor?.email || 'system'}`,
      matterId: e.matterId,
      matterNumber: e.matterNumber,
      policyIds: e.policyIds || [],
      complianceTags: e.complianceTags || [],
      sensitivity: e.sensitivity,
      line: summarizeEvent(e),
      eventHash: e.eventHash,
    })),
  };
}

export async function getAuditTrace({ db }, traceOrMatterId) {
  const all = await db.listCollection('audit_events', { pageSize: 500 });
  const events = all
    .filter((e) => e.traceId === traceOrMatterId || e.matterId === traceOrMatterId || e.matterNumber === traceOrMatterId)
    .sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')) || (a.seq || 0) - (b.seq || 0));
  return { id: traceOrMatterId, count: events.length, events };
}

export async function verifyAuditChain({ db }, { from = '', to = '' } = {}) {
  const all = await db.listCollection('audit_events', { pageSize: 500 });
  const byDay = new Map();
  for (const e of all) {
    const day = e.dayKey || String(e.timestamp || '').slice(0, 10);
    if (from && day < from) continue;
    if (to && day > to) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(e);
  }

  let verifiedCount = 0;
  const failures = [];
  const days = [];

  for (const [day, list] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => (a.seq || 0) - (b.seq || 0));
    let expectedPrev = GENESIS_HASH;
    let dayOk = true;

    for (let i = 0; i < list.length; i += 1) {
      const e = list[i];
      const expectedSeq = i + 1;
      const coreEvent = {
        eventId: e.eventId,
        dayKey: e.dayKey,
        seq: e.seq,
        timestamp: e.timestamp,
        traceId: e.traceId,
        parentEventId: e.parentEventId ?? null,
        action: e.action,
        summary: e.summary ?? '',
        actor: e.actor,
        matterId: e.matterId ?? null,
        matterNumber: e.matterNumber ?? null,
        gmailMessageId: e.gmailMessageId ?? null,
        policyIds: e.policyIds || [],
        complianceTags: e.complianceTags || [],
        sensitivity: e.sensitivity || 'internal',
        diff: e.diff ?? null,
        meta: e.meta || {},
      };
      const expectedHash = computeEventHash(expectedPrev, coreEvent);
      if (e.seq !== expectedSeq || e.prevHash !== expectedPrev || e.eventHash !== expectedHash) {
        dayOk = false;
        failures.push({ day, eventId: e.eventId, seq: e.seq, expectedSeq, prevMatch: e.prevHash === expectedPrev, hashMatch: e.eventHash === expectedHash });
      } else {
        verifiedCount += 1;
      }
      expectedPrev = e.eventHash;
    }

    const checkpoint = await db.read(`audit_checkpoints/${day}`).catch(() => null);
    if (checkpoint && checkpoint.headHash !== expectedPrev) {
      dayOk = false;
      failures.push({ day, reason: 'checkpoint headHash mismatch' });
    }
    days.push({ day, events: list.length, ok: dayOk, headHash: expectedPrev });
  }

  return { verified: failures.length === 0, verifiedCount, failures, days };
}

export async function getAuditStats({ db, now = () => Date.now() }, { days = 30 } = {}) {
  const cutoffIso = new Date(now() - days * 86_400_000).toISOString();
  const [events, matters] = await Promise.all([
    db.listCollection('audit_events', { pageSize: 500 }),
    db.listCollection('matters', { pageSize: 500 }),
  ]);

  const recentEvents = events.filter((e) => (e.timestamp || '') >= cutoffIso);
  const policyCounts = {};
  const tagCounts = {};
  let autoReplyBlocked = 0;

  for (const e of recentEvents) {
    for (const p of e.policyIds || []) policyCounts[p] = (policyCounts[p] || 0) + 1;
    for (const t of e.complianceTags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
    if (e.action === 'policy.auto_reply_blocked') autoReplyBlocked += 1;
  }

  const recentMatters = matters.filter((m) => (m.createdAt || '') >= cutoffIso);
  const byType = {};
  for (const m of recentMatters) {
    const k = m.matterType || 'unclassified';
    byType[k] = (byType[k] || 0) + 1;
  }

  return {
    days,
    totalEvents: recentEvents.length,
    totalMatters: recentMatters.length,
    autoReplyBlocked,
    byMatterType: byType,
    policyCounts,
    tagCounts,
  };
}

export async function exportAuditBundle({ db, storage, now = () => Date.now() }, { from = '', to = '', complianceTag = '', actor } = {}) {
  const { events } = await queryAuditEvents({ db }, { from, to, complianceTag, limit: 500, detail: 'full' });
  const verify = await verifyAuditChain({ db }, {
    from: from ? from.slice(0, 10) : '',
    to: to ? to.slice(0, 10) : '',
  });
  const exportedAt = new Date(now()).toISOString();
  const payload = { exportedAt, exportedBy: actor?.email || 'system', filters: { from, to, complianceTag }, chainVerification: verify, eventCount: events.length, events };
  const objectName = `audit-exports/legal-audit-${exportedAt.replace(/[:.]/g, '-')}.json`;
  const jsonText = `${JSON.stringify(payload, null, 2)}\n`;
  let url = null;
  if (storage?.bucket) {
    await storage.putObject(objectName, jsonText, { contentType: 'application/json' });
    url = await storage.createSignedReadUrl(objectName);
  }
  return { ok: true, exportedAt, eventCount: events.length, verified: verify.verified, objectName, url };
}

export function auditEventsToCsv(events = []) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['eventId', 'seq', 'timestamp', 'traceId', 'action', 'actorType', 'actorEmail', 'matterNumber', 'sensitivity', 'policies', 'complianceTags', 'summary', 'eventHash'];
  const rows = events.map((e) => [
    e.eventId,
    e.seq,
    e.timestamp,
    e.traceId,
    e.action,
    e.actor?.type || '',
    e.actor?.email || '',
    e.matterNumber || e.matterId || '',
    e.sensitivity || '',
    (e.policyIds || []).join(';'),
    (e.complianceTags || []).join(';'),
    e.summary || '',
    e.eventHash || '',
  ].map(esc).join(','));
  return [head.join(','), ...rows].join('\n');
}
