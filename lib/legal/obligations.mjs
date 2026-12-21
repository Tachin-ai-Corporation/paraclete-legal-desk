// lib/legal/obligations.mjs: Contractual obligations, renewal notice windows, DSAR statutory
// deadlines, and active litigation-hold conflict checks in Legal Desk.

import { createHash } from 'node:crypto';
import { recordAuditEvent } from '../desk-core/audit.mjs';

const VALID_KINDS = new Set(['obligation', 'renewal', 'dsar_deadline', 'litigation_hold', 'filing']);
const VALID_STATUSES = new Set(['active', 'upcoming', 'satisfied', 'waived', 'hold_active', 'hold_released']);
const DISMISSED_MATTER_RESOLUTIONS = new Set(['no_action_needed', 'duplicate']);
const WAIVABLE_OBLIGATION_STATUSES = new Set(['active', 'upcoming']);

function makeObligationId(matterId, title, kind, nowMs) {
  const hash = createHash('sha256').update(`${matterId || 'global'}|${kind}|${title}`).digest('hex').slice(0, 12);
  return `obl_${hash || nowMs}`;
}

export async function listObligations(
  ctx,
  {
    matterId = '',
    kind = '',
    status = '',
    days = null,
    q = '',
    excludeClosedMatters = false,
    includeClosedMatters = false,
  } = {},
) {
  const [all, matters] = await Promise.all([
    ctx.db.listCollection('obligations', { pageSize: 500 }),
    ctx.db.listCollection('matters', { pageSize: 500 }).catch(() => []),
  ]);
  const matterById = new Map();
  for (const m of matters || []) {
    if (m?.id) matterById.set(m.id, m);
  }
  const nowMs = ctx.now();
  const cutoffIso = days ? new Date(nowMs + Number(days) * 86_400_000).toISOString().slice(0, 10) : '';
  const search = String(q || '').trim().toLowerCase();
  const shouldExcludeDismissed = Boolean(excludeClosedMatters) || (Boolean(days) && !includeClosedMatters);

  const filtered = all
    .map((o) => {
      const m = o.matterId ? matterById.get(o.matterId) : null;
      return {
        ...o,
        matterNumber: m?.matterNumber || null,
        matterStatus: m?.status || null,
        matterResolution: m?.resolution || null,
      };
    })
    .filter((o) => {
      if (matterId && o.matterId !== matterId) return false;
      if (kind && o.kind !== kind) return false;
      if (status && o.status !== status) return false;
      const isActiveHold = o.kind === 'litigation_hold' && o.status === 'hold_active';
      const parentDismissed = o.matterStatus === 'closed' && DISMISSED_MATTER_RESOLUTIONS.has(o.matterResolution);
      if (shouldExcludeDismissed && parentDismissed && !isActiveHold) return false;
      if (cutoffIso) {
        const target = o.noticeDate || o.dueDate || '';
        if (!target || target > cutoffIso || ['satisfied', 'waived', 'hold_released'].includes(o.status)) return false;
      }
      if (search) {
        const hay = [o.title, o.party, o.section, o.quote, o.notes, o.matterNumber, ...(o.custodians || [])].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => String(a.noticeDate || a.dueDate || '9999').localeCompare(String(b.noticeDate || b.dueDate || '9999')));

  return { total: filtered.length, obligations: filtered };
}

/**
 * Auto-waives non-litigation-hold active/upcoming obligations belonging to a matter closed as
 * `no_action_needed` or `duplicate`. Active litigation holds are never auto-released.
 */
export async function cascadeObligationsOnMatterClose(ctx, matter, actor, { resolution = '' } = {}) {
  const res = String(resolution || matter?.resolution || '').trim().toLowerCase();
  if (!matter?.id || !DISMISSED_MATTER_RESOLUTIONS.has(res)) {
    return { waivedIds: [], skippedHoldIds: [] };
  }
  const all = await ctx.db.listCollection('obligations', { pageSize: 500 });
  const nowIso = new Date(ctx.now()).toISOString();
  const waivedIds = [];
  const skippedHoldIds = [];
  const noteSuffix = `Auto-waived: parent matter ${matter.matterNumber || matter.id} closed (${res})`;

  for (const o of all) {
    if (o.matterId !== matter.id) continue;
    if (o.kind === 'litigation_hold') {
      if (o.status === 'hold_active') skippedHoldIds.push(o.id);
      continue;
    }
    if (!WAIVABLE_OBLIGATION_STATUSES.has(o.status)) continue;
    const prevNotes = String(o.notes || '').trim();
    const notes = prevNotes ? (prevNotes.includes(noteSuffix) ? prevNotes : `${prevNotes}\n${noteSuffix}`) : noteSuffix;
    await ctx.db.patchFields(`obligations/${o.id}`, {
      status: 'waived',
      notes,
      updatedAt: nowIso,
    });
    await recordAuditEvent(ctx, {
      action: 'legal.obligation_updated',
      summary: `Auto-waived obligation ${o.id} (${o.status} -> waived) because ${matter.matterNumber || matter.id} closed (${res})`,
      actor,
      matterId: matter.id,
      matterNumber: matter.matterNumber || null,
      diff: { status: { from: o.status, to: 'waived' } },
      meta: { obligationId: o.id, reason: 'parent_matter_closed', resolution: res },
    });
    waivedIds.push(o.id);
  }

  return { waivedIds, skippedHoldIds };
}

export async function upsertObligation(ctx, payload = {}, actor) {
  const title = String(payload.title || '').trim();
  if (!title) throw Object.assign(new Error('title is required'), { status: 400 });
  const kind = String(payload.kind || 'obligation').trim().toLowerCase();
  if (!VALID_KINDS.has(kind)) throw Object.assign(new Error(`invalid kind '${kind}'`), { status: 400 });

  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const id = payload.id || makeObligationId(payload.matterId, title, kind, nowMs);
  const existing = await ctx.db.read(`obligations/${id}`).catch(() => null);
  const defaultStatus = kind === 'litigation_hold' ? 'hold_active' : 'active';

  const record = {
    id,
    matterId: payload.matterId || existing?.matterId || null,
    title,
    kind,
    status: payload.status && VALID_STATUSES.has(payload.status) ? payload.status : (existing?.status || defaultStatus),
    party: payload.party || existing?.party || '',
    section: payload.section || existing?.section || '',
    dueDate: payload.dueDate || existing?.dueDate || '',
    noticeDate: payload.noticeDate || existing?.noticeDate || '',
    triggerRule: payload.triggerRule || existing?.triggerRule || '',
    custodians: Array.isArray(payload.custodians) ? payload.custodians.map((c) => String(c).trim()).filter(Boolean) : (existing?.custodians || []),
    quote: payload.quote || existing?.quote || '',
    notes: payload.notes || existing?.notes || '',
    isSimulation: Boolean(payload.isSimulation ?? existing?.isSimulation),
    createdBy: existing?.createdBy || actor?.email || 'agent',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.write(`obligations/${id}`, record);
  if (record.matterId && (actor?.role === 'agent' || actor?.type === 'agent')) {
    const matter = await ctx.db.read(`matters/${record.matterId}`).catch(() => null);
    if (matter) {
      const actionEntry = {
        actor: actor?.email || 'agent',
        actorRole: 'agent',
        kind: 'agent',
        action: 'record_obligation',
        charsChanged: title.length + String(record.quote || '').length,
        detail: `${kind}:${id}`,
        at: nowIso,
      };
      await ctx.db.patchFields(`matters/${record.matterId}`, {
        agentActions: [...(matter.agentActions || []), actionEntry],
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }
  await recordAuditEvent(ctx, {
    action: kind === 'litigation_hold' ? 'legal.litigation_hold_recorded' : 'legal.obligation_recorded',
    summary: `Recorded ${kind} "${title}"${record.noticeDate || record.dueDate ? ` (due ${record.noticeDate || record.dueDate})` : ''}`,
    actor,
    matterId: record.matterId,
    complianceTags: kind === 'litigation_hold' ? ['legal:litigation_hold'] : ['legal:obligation_tracking'],
    sensitivity: kind === 'litigation_hold' ? 'privileged_confidential' : 'confidential',
    meta: { obligationId: id, kind, custodians: record.custodians },
  });

  return { ok: true, obligation: record };
}

export async function updateObligation(ctx, id, patch = {}, actor) {
  const existing = await ctx.db.read(`obligations/${id}`);
  if (!existing) throw Object.assign(new Error(`Obligation not found: ${id}`), { status: 404 });
  const nextStatus = patch.status ? String(patch.status).trim().toLowerCase() : existing.status;
  if (!VALID_STATUSES.has(nextStatus)) throw Object.assign(new Error(`invalid status '${nextStatus}'`), { status: 400 });

  const nowIso = new Date(ctx.now()).toISOString();
  const update = {
    status: nextStatus,
    ...(patch.notes !== undefined ? { notes: String(patch.notes || '').trim() } : {}),
    updatedAt: nowIso,
  };
  await ctx.db.patchFields(`obligations/${id}`, update);
  await recordAuditEvent(ctx, {
    action: 'legal.obligation_updated',
    summary: `Updated obligation ${id} (${existing.status} -> ${nextStatus})`,
    actor,
    matterId: existing.matterId || null,
    diff: { status: { from: existing.status, to: nextStatus } },
  });
  return { ok: true, obligation: { ...existing, ...update } };
}

/**
 * Checks whether a query string (email, account ID, entity, or custodian) matches any active
 * `litigation_hold` record so DSAR deletion requests halt immediately on preservation conflicts.
 */
export async function checkObligationConflicts(ctx, { query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { query: '', hasConflict: false, conflicts: [] };
  const tokens = q.split(/[\s,;]+/).filter((t) => t.length >= 3);
  const all = await ctx.db.listCollection('obligations', { pageSize: 500 });
  const activeHolds = all.filter((o) => o.kind === 'litigation_hold' && o.status === 'hold_active');

  const conflicts = activeHolds.filter((hold) => {
    const hay = [
      hold.title,
      hold.party,
      hold.notes,
      hold.quote,
      ...(hold.custodians || []),
    ].filter(Boolean).join(' ').toLowerCase();
    if (hay.includes(q)) return true;
    return tokens.some((tok) => hay.includes(tok));
  });

  return { query: q, hasConflict: conflicts.length > 0, conflicts };
}
