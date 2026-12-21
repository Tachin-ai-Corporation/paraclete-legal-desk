import crypto from 'node:crypto';
import { recordAuditEvent, newTraceId } from '../desk-core/audit.mjs';
import { wakeParacleteAgent } from '../desk-core/wake-agent.mjs';
import { ConflictError } from '../desk-core/firestore.mjs';
import { evaluateLegalPolicies } from './policies.mjs';
import { cascadeObligationsOnMatterClose } from './obligations.mjs';
import {
  searchCompanyKnowledge,
  submitPrecedentCandidate,
  cleanupSimulationKnowledge,
} from '../desk-core/company-knowledge.mjs';

const VALID_MATTER_TYPES = new Set([
  'msa', 'nda', 'dpa', 'vendor', 'dsar', 'subpoena', 'litigation_hold', 'corporate', 'employment', 'ip', 'advisory', 'general',
]);
const MATTER_TYPE_ALIASES = {
  vendor_msa: 'msa',
  dpa_dsar: 'dsar',
  corporate_gov: 'corporate',
  general_legal: 'general',
};

const VALID_STATUSES = new Set([
  'new', 'agent_preparing', 'needs_counsel', 'counterparty_waiting', 'reopened', 'executed_vault', 'closed', 'quarantine',
]);
const STATUS_ALIASES = {
  triaging: 'agent_preparing',
  waiting_counsel: 'needs_counsel',
  waiting_counterparty: 'counterparty_waiting',
  escalated: 'quarantine',
};

const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const PRIORITY_ALIASES = { p0: 'urgent', p1: 'high', p2: 'medium', p3: 'low' };
const VALID_RISKS = new Set(['low', 'medium', 'high', 'critical']);

export function normalizeMatterType(v) {
  const raw = String(v || '').trim().toLowerCase();
  const mapped = MATTER_TYPE_ALIASES[raw] || raw;
  return VALID_MATTER_TYPES.has(mapped) ? mapped : 'general';
}

export function normalizeMatterStatus(v) {
  const raw = String(v || '').trim().toLowerCase();
  const mapped = STATUS_ALIASES[raw] || raw;
  return VALID_STATUSES.has(mapped) ? mapped : null;
}

export function normalizePriority(v) {
  const raw = String(v || '').trim().toLowerCase();
  const mapped = PRIORITY_ALIASES[raw] || raw;
  return VALID_PRIORITIES.has(mapped) ? mapped : 'medium';
}

export function normalizeRisk(v) {
  const raw = String(v || '').trim().toLowerCase();
  return VALID_RISKS.has(raw) ? raw : 'medium';
}

function countChars(val) {
  if (val == null) return 0;
  if (typeof val === 'string') return val.length;
  try {
    return JSON.stringify(val).length;
  } catch {
    return String(val).length;
  }
}

function isAgentActor(actor) {
  return Boolean(actor && (actor.role === 'agent' || actor.type === 'agent'));
}

function isHumanActor(actor) {
  if (!actor || isAgentActor(actor)) return false;
  return actor.type === 'human';
}

function makeActionEntry(actor, action, charsChanged, detail = '', nowMs = Date.now()) {
  return {
    actor: actor?.email || 'unknown',
    actorRole: actor?.role || 'unknown',
    kind: isAgentActor(actor) ? 'agent' : 'human',
    action,
    charsChanged: Number(charsChanged) || 0,
    detail: String(detail || '').slice(0, 240),
    at: new Date(nowMs).toISOString(),
  };
}

export async function resolveIntakeAddress(ctx) {
  if (process.env.LEGAL_DESK_INTAKE_ADDRESS) return process.env.LEGAL_DESK_INTAKE_ADDRESS.trim().toLowerCase();
  const org = await ctx.db.read('org_settings/default').catch(() => null);
  if (org?.intakeAddress) return String(org.intakeAddress).trim().toLowerCase();
  const ws = await ctx.defaultDb.read('config/workspace_account').catch(() => null);
  if (ws?.account) return String(ws.account).trim().toLowerCase();
  return 'legal@example.com';
}

export async function resolveWatchedMailbox(ctx) {
  if (process.env.LEGAL_DESK_WATCHED_MAILBOX) return process.env.LEGAL_DESK_WATCHED_MAILBOX.trim().toLowerCase();
  const org = await ctx.db.read('org_settings/default').catch(() => null);
  if (org?.watchedMailbox) return String(org.watchedMailbox).trim().toLowerCase();
  if (org?.routingMailbox) return String(org.routingMailbox).trim().toLowerCase();
  const ws = await ctx.defaultDb.read('config/workspace_account').catch(() => null);
  if (ws?.account) return String(ws.account).trim().toLowerCase();
  return resolveIntakeAddress(ctx);
}

export function computeHumanEffortRatio(matter) {
  const humanActionsList = Array.isArray(matter?.humanActions) ? matter.humanActions : [];
  const agentActionsList = Array.isArray(matter?.agentActions) ? matter.agentActions : [];
  const humanActions = humanActionsList.length;
  const agentActions = agentActionsList.length;
  const totalActions = humanActions + agentActions;
  const humanChars = humanActionsList.reduce((acc, a) => acc + (Number(a.charsChanged) || 0), 0);
  const agentChars = agentActionsList.reduce((acc, a) => acc + (Number(a.charsChanged) || 0), 0);
  const totalChars = humanChars + agentChars;
  const actionRatio = totalActions > 0 ? humanActions / totalActions : 0;
  const charRatio = totalChars > 0 ? humanChars / totalChars : 0;
  const her = Math.max(actionRatio, charRatio);
  return {
    humanActions,
    agentActions,
    totalActions,
    actionRatio: Number(actionRatio.toFixed(4)),
    humanChars,
    agentChars,
    totalChars,
    charRatio: Number(charRatio.toFixed(4)),
    her: Number(her.toFixed(4)),
    passes5Percent: her <= 0.05,
  };
}

export function computeEditDeltaChars(originalText = '', editedText = '') {
  const a = String(originalText || '').trim();
  const b = String(editedText || '').trim();
  if (a === b) return 0;
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < (minLen - prefix) && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
  return Math.max(1, Math.max(a.length - prefix - suffix, b.length - prefix - suffix));
}

function summarizeLastAction(rawMatter) {
  const actions = [
    ...(Array.isArray(rawMatter?.humanActions) ? rawMatter.humanActions : []),
    ...(Array.isArray(rawMatter?.agentActions) ? rawMatter.agentActions : []),
  ].sort((a, b) => String(a?.at || '').localeCompare(String(b?.at || '')));
  const latest = actions[actions.length - 1];
  const isExternal = rawMatter?.status === 'new' || rawMatter?.status === 'reopened' || rawMatter?.status === 'counterparty_waiting';
  if (!latest) {
    return { scope: 'external', label: 'Inbound request' };
  }
  const map = {
    create_matter: 'Inbound request',
    record_triage: 'Triaged by Legal Advisor',
    attach_redline: 'Redline package staged',
    save_draft: 'Draft staged for counsel',
    send_reply: 'Reply dispatched',
    add_note: 'Internal note',
    'decision:approve_draft': 'Draft approved by counsel',
    'decision:reject_draft': 'Draft returned for revision',
    'decision:redline_decision': 'Redline reviewed',
    'decision:redline_decision_all': 'All redlines reviewed',
  };
  return {
    scope: latest.action === 'create_matter' || isExternal ? 'external' : 'internal',
    label: map[latest.action] || String(latest.action || 'Updated').replace(/[:._]/g, ' '),
  };
}

const TYPE_TAG_MAP = Object.freeze({
  litigation_hold: 'litigation-hold',
});

export function normalizeTag(t) {
  return String(t || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function deriveMatterTags(rawMatter = {}) {
  const explicit = Array.isArray(rawMatter.tags) ? rawMatter.tags.map(normalizeTag).filter(Boolean) : [];
  const tags = new Set();
  const typeTag = TYPE_TAG_MAP[rawMatter.matterType] || normalizeTag(rawMatter.matterType);
  if (typeTag && typeTag !== 'general') tags.add(typeTag);
  for (const t of explicit) tags.add(t);
  if (rawMatter.status === 'needs_counsel' || rawMatter.activeDraft?.status === 'pending_approval') tags.add('draft-ready');
  if ((rawMatter.redlines?.length || 0) > 0) tags.add('redlines');
  if ((rawMatter.aiTriage?.missingExhibits?.length || 0) > 0) tags.add('missing-exhibits');
  const rk = String(rawMatter.riskLevel || rawMatter.riskTier || '').toLowerCase();
  if (rk === 'high' || rk === 'critical') tags.add('high-risk');
  return [...tags];
}

export function enrichMatterForView(rawMatter, nowMs = Date.now()) {
  if (!rawMatter) return null;
  const risk = rawMatter.riskLevel || rawMatter.riskTier || 'medium';
  const updatedMs = Date.parse(rawMatter.updatedAt || rawMatter.createdAt || '') || nowMs;
  const createdMs = Date.parse(rawMatter.createdAt || '') || updatedMs;
  const assigneeEmail = rawMatter.assigneeEmail ? String(rawMatter.assigneeEmail).toLowerCase() : '';
  const tags = Array.isArray(rawMatter.tags) ? [...new Set(rawMatter.tags.map(normalizeTag).filter(Boolean))] : [];
  return {
    ...rawMatter,
    title: rawMatter.title || rawMatter.subject || 'Untitled legal request',
    subject: rawMatter.subject || rawMatter.title || 'Untitled legal request',
    riskLevel: risk,
    riskTier: risk,
    resolution: rawMatter.resolution || null,
    tags,
    allTags: deriveMatterTags(rawMatter),
    activeDraft: rawMatter.activeDraft || rawMatter.latestDraft || null,
    latestDraft: rawMatter.latestDraft || rawMatter.activeDraft || null,
    assigneeEmail: assigneeEmail || null,
    assignee: assigneeEmail
      ? { email: assigneeEmail, name: rawMatter.assigneeName || assigneeEmail.split('@')[0] }
      : null,
    requester: rawMatter.requester || {
      email: rawMatter.requesterEmail || '',
      name: rawMatter.requesterName || '',
    },
    ageMs: Math.max(0, nowMs - updatedMs),
    createdAgeMs: Math.max(0, nowMs - createdMs),
    lastActionAt: rawMatter.updatedAt || rawMatter.createdAt || null,
    lastAction: summarizeLastAction(rawMatter),
    metrics: computeHumanEffortRatio(rawMatter),
  };
}

export async function findMatter(db, idOrNumber) {
  if (!idOrNumber) return null;
  const clean = String(idOrNumber).trim();
  const byId = await db.read(`matters/${clean}`).catch(() => null);
  if (byId) return byId;
  if (/^(SIM-)?MAT-\d+$/i.test(clean)) {
    const found = await db.query({
      collectionId: 'matters',
      filters: [{ field: 'matterNumber', op: 'EQUAL', value: clean.toUpperCase() }],
      limit: 1,
    });
    return found[0] || null;
  }
  return null;
}

async function allocateMatterNumber(ctx, isSimulation = false) {
  const docPath = isSimulation ? 'counters/sim_matters' : 'counters/matters';
  const prefix = isSimulation ? 'SIM-MAT' : 'MAT';
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const existing = await ctx.db.read(docPath);
    const nowIso = new Date(ctx.now()).toISOString();
    if (!existing) {
      try {
        await ctx.db.createOnly(docPath, { nextNumber: 1002, updatedAt: nowIso });
        return `${prefix}-1001`;
      } catch (err) {
        if (err instanceof ConflictError || err?.status === 409) continue;
        throw err;
      }
    }
    const current = Number(existing.nextNumber || 1001);
    try {
      await ctx.db.updateIfUnmodified(docPath, { nextNumber: current + 1, updatedAt: nowIso }, existing._updateTime);
      return `${prefix}-${current}`;
    } catch (err) {
      if (err instanceof ConflictError || err?.status === 409) continue;
      throw err;
    }
  }
  return `${prefix}-${ctx.now()}`;
}

const RISK_RANK = { critical: 4, high: 3, medium: 2, low: 1 };
const PRIORITY_RANK = { urgent: 4, high: 3, medium: 2, low: 1 };
const CLOSED_MATTER_STATUSES = new Set(['executed_vault', 'closed']);

export async function listMatters(ctx, query = {}) {
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
  const raw = await ctx.db.listCollection('matters', { pageSize: 250 });
  const search = String(query.q || query.search || '').trim().toLowerCase();
  const viewerEmail = String(query.viewerEmail || '').trim().toLowerCase();
  const intakeAddress = await resolveIntakeAddress(ctx);
  const nowMs = ctx.now();

  let items = raw.map((d) => enrichMatterForView(d, nowMs));

  if (query.simulation === 'true' || query.simulation === true) {
    items = items.filter((m) => m.isSimulation === true);
  } else if (query.simulation === 'false' || query.simulation === false) {
    items = items.filter((m) => !m.isSimulation);
  }

  const counts = {
    all: items.length,
    open: 0,
    needs_counsel: 0,
    agent_preparing: 0,
    counterparty_waiting: 0,
    quarantine: 0,
    closed: 0,
  };
  const workQueues = { mine: 0, unassigned: 0, open: 0 };
  const byAssignee = {};

  for (const m of items) {
    if (m.status === 'needs_counsel' || m.status === 'reopened') counts.needs_counsel += 1;
    else if (m.status === 'new' || m.status === 'agent_preparing') counts.agent_preparing += 1;
    else if (m.status === 'counterparty_waiting') counts.counterparty_waiting += 1;
    else if (m.status === 'quarantine') counts.quarantine += 1;
    else if (CLOSED_MATTER_STATUSES.has(m.status)) counts.closed += 1;

    if (!CLOSED_MATTER_STATUSES.has(m.status) && m.status !== 'quarantine') {
      counts.open += 1;
      workQueues.open += 1;
      const ae = String(m.assigneeEmail || '').toLowerCase();
      if (!ae) workQueues.unassigned += 1;
      else {
        byAssignee[ae] = (byAssignee[ae] || 0) + 1;
        if (viewerEmail && ae === viewerEmail) workQueues.mine += 1;
      }
    }
  }

  if (query.status) {
    const statuses = new Set(
      String(query.status)
        .split(',')
        .map((s) => normalizeMatterStatus(s) || s.trim().toLowerCase())
        .filter(Boolean),
    );
    items = items.filter((m) => statuses.has(m.status));
  }
  if (query.workQueue === 'mine') {
    items = items.filter((m) => !CLOSED_MATTER_STATUSES.has(m.status) && viewerEmail && String(m.assigneeEmail || '').toLowerCase() === viewerEmail);
  } else if (query.workQueue === 'unassigned') {
    items = items.filter((m) => !CLOSED_MATTER_STATUSES.has(m.status) && !m.assigneeEmail);
  }
  if (query.matterType) {
    const mt = normalizeMatterType(query.matterType);
    items = items.filter((m) => m.matterType === mt);
  }
  if (query.priority) {
    const pr = normalizePriority(query.priority);
    items = items.filter((m) => m.priority === pr);
  }
  if (query.riskLevel || query.riskTier) {
    const rk = normalizeRisk(query.riskLevel || query.riskTier);
    items = items.filter((m) => m.riskLevel === rk);
  }
  if (query.assignee) {
    const a = String(query.assignee).trim().toLowerCase();
    if (a === 'me' && viewerEmail) {
      items = items.filter((m) => String(m.assigneeEmail || '').toLowerCase() === viewerEmail);
    } else if (a === 'unassigned') {
      items = items.filter((m) => !m.assigneeEmail);
    } else {
      items = items.filter((m) => String(m.assigneeEmail || '').toLowerCase() === a);
    }
  }
  if (query.policy) {
    items = items.filter((m) => (m.matchedPolicies || m.policyHits || []).includes(query.policy));
  }
  if (search) {
    items = items.filter((m) => {
      const hay = `${m.matterNumber} ${m.subject} ${m.counterparty} ${m.requesterEmail} ${m.summary} ${(m.allTags || []).join(' ')}`.toLowerCase();
      return hay.includes(search);
    });
  }

  const tagCounts = {};
  for (const m of items) {
    for (const t of m.allTags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
  }

  if (query.tag) {
    const targetTag = normalizeTag(query.tag);
    if (targetTag) items = items.filter((m) => (m.allTags || []).includes(targetTag));
  }

  const sortMode = String(query.sort || 'recent').trim();
  if (sortMode === 'risk_aging') {
    items.sort((a, b) => (
      (RISK_RANK[b.riskLevel] || 0) - (RISK_RANK[a.riskLevel] || 0)
      || (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0)
      || (b.ageMs || 0) - (a.ageMs || 0)
    ));
  } else if (sortMode === 'external_aging_desc') {
    items.sort((a, b) => {
      const extA = a.lastAction?.scope === 'external' ? 1 : 0;
      const extB = b.lastAction?.scope === 'external' ? 1 : 0;
      return (extB - extA) || ((b.ageMs || 0) - (a.ageMs || 0));
    });
  } else if (sortMode === 'aging_desc') {
    items.sort((a, b) => (b.ageMs || 0) - (a.ageMs || 0));
  } else {
    items.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  }

  return { matters: items.slice(0, limit), total: items.length, counts, workQueues, byAssignee, tagCounts, intakeAddress };
}

export async function getMatterInteractions(ctx, matterId) {
  const rows = await ctx.db.query({
    collectionId: 'interactions',
    filters: [{ field: 'matterId', op: 'EQUAL', value: matterId }],
    limit: 200,
  });
  return rows
    .map((r) => ({
      ...r,
      kind: r.kind || (r.direction === 'outbound' ? 'outbound_reply' : r.direction === 'internal_note' ? 'internal_note' : 'inbound_email'),
      fromEmail: r.fromEmail || r.from || '',
      toEmail: r.toEmail || r.to || '',
      authorEmail: r.authorEmail || r.from || '',
      textBody: r.textBody || r.body || '',
    }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

export async function getMatter(ctx, id) {
  const found = await findMatter(ctx.db, id);
  if (!found) return null;
  const matter = enrichMatterForView(found);
  const interactions = await getMatterInteractions(ctx, matter.id);
  return { matter, interactions, messages: interactions };
}

export async function createMatter(ctx, payload, actor) {
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const isSimulation = Boolean(payload.isSimulation);
  const id = payload.id || crypto.randomUUID();
  const matterNumber = payload.matterNumber || (await allocateMatterNumber(ctx, isSimulation));
  const matterType = normalizeMatterType(payload.matterType);
  const priority = normalizePriority(payload.priority);
  const riskLevel = normalizeRisk(payload.riskLevel || payload.riskTier);
  const intakeAddress = await resolveIntakeAddress(ctx);

  const bodyText = String(payload.body || payload.summary || '');
  const subject = String(payload.subject || payload.title || 'Untitled legal request').trim();
  const policyEval = evaluateLegalPolicies({
    matter: { matterType, riskLevel, priority, isSimulation },
    subject,
    messageText: bodyText,
  });

  const actionEntry = makeActionEntry(actor, 'create_matter', countChars(subject) + countChars(bodyText), '', nowMs);
  const initialStatus = policyEval.promptInjectionHit || matterType === 'subpoena'
    ? 'quarantine'
    : 'new';
  const effectivePriority = (riskLevel === 'critical' || initialStatus === 'quarantine') && priority !== 'urgent'
    ? 'high'
    : priority;

  const requesterEmail = String(payload.requesterEmail || actor?.email || '');
  const requesterName = String(payload.requesterName || actor?.displayName || actor?.name || '');

  const kbHits = await searchCompanyKnowledge(ctx, {
    query: `${subject}\n${bodyText.slice(0, 1500)}`,
    limit: 6,
  }).catch(() => []);
  const matchedKnowledge = kbHits.map((h) => ({
    hitType: h.hitType,
    id: h.id,
    driveId: h.driveId || '',
    title: h.title,
    category: h.category,
    section: h.section || '',
    snippet: String(h.snippet || '').slice(0, 320),
    isStale: Boolean(h.isStale),
    ageDays: h.ageDays ?? null,
    approvedBy: h.approvedBy || '',
    sourceRef: h.sourceRef || '',
  }));

  const agentInitialActions = isAgentActor(actor) ? [actionEntry] : [];
  if (matchedKnowledge.length > 0) {
    agentInitialActions.push(makeActionEntry(
      { type: 'agent', email: 'knowledge@system', role: 'agent' },
      'match_company_knowledge',
      matchedKnowledge.reduce((a, h) => a + h.snippet.length, 0),
      `matched=${matchedKnowledge.length}`,
      nowMs,
    ));
  }

  const matter = {
    id,
    matterNumber,
    title: subject,
    subject,
    matterType,
    status: initialStatus,
    priority: effectivePriority,
    riskLevel,
    riskTier: riskLevel,
    sensitivity: policyEval.effectiveSensitivity,
    counterparty: String(payload.counterparty || ''),
    counterpartyEmail: String(payload.counterpartyEmail || ''),
    requesterEmail,
    requesterName,
    requester: { email: requesterEmail, name: requesterName },
    assigneeEmail: payload.assigneeEmail ? String(payload.assigneeEmail).toLowerCase() : null,
    intakeAddress,
    intakeChannel: String(payload.intakeChannel || 'email'),
    gmailThreadId: String(payload.gmailThreadId || ''),
    gmailMessageIds: Array.isArray(payload.gmailMessageIds) ? payload.gmailMessageIds : [],
    driveDocIds: Array.isArray(payload.driveDocIds)
      ? [...new Set(payload.driveDocIds.map((d) => String(d || '').trim()).filter(Boolean))]
      : [],
    tags: Array.isArray(payload.tags)
      ? [...new Set(payload.tags.map(normalizeTag).filter(Boolean))]
      : [],
    matchedKnowledge,
    summary: String(payload.summary || bodyText.slice(0, 600)),
    playbookStatus: 'pending',
    aiTriage: null,
    prepBundle: payload.prepBundle || null,
    redlines: Array.isArray(payload.redlines) ? payload.redlines : [],
    drafts: [],
    activeDraft: null,
    latestDraft: null,
    matchedPolicies: policyEval.matchedPolicies,
    policyHits: policyEval.matchedPolicies,
    complianceTags: policyEval.complianceTags,
    escalationReasons: policyEval.reasons,
    requireApproverRole: policyEval.requireApproverRole,
    promptInjectionHit: policyEval.promptInjectionHit,
    blockAutoReply: Boolean(policyEval.blockAutoReply),
    humanActions: (payload.intakeChannel === 'email' || payload.intakeChannel === 'simulation' || !payload.intakeChannel)
      ? []
      : (isHumanActor(actor) ? [actionEntry] : []),
    agentActions: agentInitialActions,
    isSimulation,
    simulationScenarioId: String(payload.simulationScenarioId || ''),
    createdAt: nowIso,
    updatedAt: nowIso,
    closedAt: null,
  };

  await ctx.db.write(`matters/${id}`, matter);

  const interactionKind = (matter.intakeChannel === 'email' || matter.intakeChannel === 'simulation')
    ? 'inbound_email'
    : 'internal_note';
  const interactionId = crypto.randomUUID();
  await ctx.db.write(`interactions/${interactionId}`, {
    id: interactionId,
    matterId: id,
    matterNumber,
    kind: interactionKind,
    direction: interactionKind === 'internal_note' ? 'internal_note' : 'inbound',
    channel: matter.intakeChannel,
    from: requesterEmail,
    fromEmail: requesterEmail,
    to: intakeAddress,
    toEmail: intakeAddress,
    subject,
    body: bodyText,
    textBody: bodyText,
    gmailMessageId: matter.gmailMessageIds[0] || '',
    attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
    isSimulation,
    createdAt: nowIso,
  });

  await recordAuditEvent(ctx, {
    traceId: payload.traceId || newTraceId(),
    action: 'matter.created',
    summary: `Matter ${matterNumber} created (${matterType}, risk=${riskLevel}, channel=${matter.intakeChannel})`,
    actor,
    matterId: id,
    matterNumber,
    policyIds: policyEval.matchedPolicies,
    complianceTags: policyEval.complianceTags,
    sensitivity: policyEval.effectiveSensitivity,
    meta: { intakeAddress, isSimulation, blockAutoReply: matter.blockAutoReply, kbMatches: matchedKnowledge.length },
  });

  if (payload.wakeAgent !== false && !isAgentActor(actor)) {
    const kbSummary = matchedKnowledge.length > 0
      ? `\n\nMatched Company Knowledge & Approved Precedents (run kb-search for full context):\n${matchedKnowledge.map((h) => `- [${h.hitType}${h.driveId ? ` drive=${h.driveId}` : ''}${h.isStale ? ' STALE' : ''}] ${h.title}: ${h.snippet}`).join('\n')}`
      : '';
    await wakeParacleteAgent(ctx, {
      eventKey: `matter_${matterNumber}_${nowMs}`,
      title: `New legal matter ${matterNumber}: ${subject}`,
      entityId: id,
      entityNumber: matterNumber,
      portalPath: `/matters/${id}`,
      summaryLine: `${matterNumber} (${matterType}, risk=${riskLevel}) from ${requesterEmail || 'unknown'} via ${intakeAddress}`,
      instruction: `Triage ${matterNumber} (${id}) using your legal playbooks, kb-search, and legal-desk CLIs (legal-triage, legal-redline, legal-draft, legal-obligations, legal-note). Run legal-check on source docs without modifying originals. Prepare complete prepBundle + 1-click questionsForCounsel. NEVER send external replies without explicit human counsel approval.${kbSummary}`,
      meta: { matterId: id, matterNumber, matterType, isSimulation, simulationScenarioId: matter.simulationScenarioId },
    }).catch(() => {});
  }

  return { ok: true, matter: enrichMatterForView(matter) };
}

export async function updateMatter(ctx, id, patch, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const updated = { ...cur };
  if (patch.subject !== undefined || patch.title !== undefined) {
    const t = String(patch.subject ?? patch.title);
    updated.subject = t;
    updated.title = t;
  }
  if (patch.matterType !== undefined) updated.matterType = normalizeMatterType(patch.matterType);
  if (patch.status !== undefined) {
    const next = normalizeMatterStatus(patch.status);
    if (next) {
      updated.status = next;
      if (next === 'closed' || next === 'executed_vault') {
        if (!updated.closedAt) updated.closedAt = nowIso;
        updated.resolution = patch.resolution || updated.resolution || 'completed';
      } else {
        updated.resolution = null;
      }
    }
  }
  if (patch.resolution !== undefined && updated.status !== 'closed' && updated.status !== 'executed_vault') {
    updated.resolution = patch.resolution || null;
  }
  if (Array.isArray(patch.tags)) {
    updated.tags = [...new Set(patch.tags.map(normalizeTag).filter(Boolean))];
  }
  if (patch.priority !== undefined) updated.priority = normalizePriority(patch.priority);
  if (patch.riskLevel !== undefined || patch.riskTier !== undefined) {
    const rk = normalizeRisk(patch.riskLevel || patch.riskTier);
    updated.riskLevel = rk;
    updated.riskTier = rk;
  }
  if (patch.assigneeEmail !== undefined) {
    const rawAsg = patch.assigneeEmail ? String(patch.assigneeEmail).trim().toLowerCase() : '';
    updated.assigneeEmail = rawAsg === 'me' ? (actor?.email ? String(actor.email).toLowerCase() : null) : (rawAsg || null);
  }
  if (patch.counterparty !== undefined) updated.counterparty = String(patch.counterparty);
  if (patch.counterpartyEmail !== undefined) updated.counterpartyEmail = String(patch.counterpartyEmail);
  if (patch.summary !== undefined) updated.summary = String(patch.summary);
  if (Array.isArray(patch.driveDocIds)) updated.driveDocIds = patch.driveDocIds;

  const entry = makeActionEntry(actor, 'update_matter', countChars(patch), patch.reason || '', nowMs);
  if (isAgentActor(actor)) updated.agentActions = [...(cur.agentActions || []), entry];
  else if (isHumanActor(actor)) updated.humanActions = [...(cur.humanActions || []), entry];
  updated.updatedAt = nowIso;

  await ctx.db.write(`matters/${cur.id}`, updated);
  let waivedObligationIds = [];
  if (
    updated.status === 'closed'
    && ['no_action_needed', 'duplicate'].includes(updated.resolution)
    && (cur.status !== 'closed' || cur.resolution !== updated.resolution)
  ) {
    const cascaded = await cascadeObligationsOnMatterClose(ctx, updated, actor, { resolution: updated.resolution });
    waivedObligationIds = cascaded.waivedIds;
  }
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.updated',
    summary: `Matter ${cur.matterNumber} updated (status=${updated.status}, priority=${updated.priority})`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    diff: { before: { status: cur.status, priority: cur.priority }, after: { status: updated.status, priority: updated.priority } },
  });

  return {
    ok: true,
    matter: enrichMatterForView(updated),
    ...(waivedObligationIds.length ? { waivedObligationIds } : {}),
  };
}

export async function recordMatterTriage(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const matterType = payload.matterType ? normalizeMatterType(payload.matterType) : cur.matterType;
  const riskLevel = (payload.riskLevel || payload.riskTier) ? normalizeRisk(payload.riskLevel || payload.riskTier) : (cur.riskLevel || 'medium');
  const priority = payload.priority ? normalizePriority(payload.priority) : cur.priority;
  const summary = payload.summary !== undefined ? String(payload.summary) : cur.summary;
  const playbookStatus = String(payload.playbookStatus || cur.playbookStatus || 'aligned');
  const missingExhibits = Array.isArray(payload.missingExhibits) ? payload.missingExhibits : [];

  const policyEval = evaluateLegalPolicies({
    matter: { ...cur, matterType, riskLevel, priority },
    subject: cur.subject,
    messageText: summary,
    aiTriage: { ...payload, matterType, summary },
  });

  const questionsForCounsel = Array.isArray(payload.questionsForCounsel)
    ? payload.questionsForCounsel.map((q, idx) => ({
        id: q.id || `q_${idx + 1}`,
        prompt: String(q.prompt || ''),
        options: Array.isArray(q.options) ? q.options : [],
        recommendedOptionId: q.recommendedOptionId || null,
        selectedOptionId: null,
        decidedBy: null,
        decidedAt: null,
      }))
    : cur.prepBundle?.questionsForCounsel || [];

  const aiTriage = {
    matterType,
    priority,
    riskLevel,
    summary,
    playbookStatus,
    missingExhibits,
    extractedFields: payload.extractedFields || null,
    suggestAutoReceipt: Boolean(payload.suggestAutoReceipt),
    updatedAt: nowIso,
    preparedBy: actor?.email || 'agent',
  };

  const prepBundle = {
    ...(cur.prepBundle || {}),
    executiveSummary: String(payload.executiveSummary || summary || ''),
    playbookStatus,
    missingExhibits,
    extractedFields: payload.extractedFields || cur.prepBundle?.extractedFields || null,
    clauseFindings: Array.isArray(payload.clauseFindings) ? payload.clauseFindings : cur.prepBundle?.clauseFindings || [],
    questionsForCounsel,
    updatedAt: nowIso,
    preparedBy: actor?.email || 'agent',
  };

  let nextStatus = cur.status;
  const forceQuarantine = (cur.promptInjectionHit || policyEval.promptInjectionHit || matterType === 'subpoena') && isAgentActor(actor);
  if (forceQuarantine) {
    nextStatus = 'quarantine';
  } else if (payload.status && normalizeMatterStatus(payload.status)) {
    nextStatus = normalizeMatterStatus(payload.status);
  } else if (playbookStatus === 'incomplete_exhibits') {
    nextStatus = 'needs_counsel';
  } else if (
    playbookStatus === 'deviations_found' ||
    playbookStatus === 'escalate_counsel' ||
    riskLevel === 'high' ||
    riskLevel === 'critical' ||
    questionsForCounsel.length > 0 ||
    missingExhibits.length > 0
  ) {
    nextStatus = 'needs_counsel';
  } else if (cur.status === 'new') {
    nextStatus = 'agent_preparing';
  }

  const complianceTags = [...new Set([
    ...(cur.complianceTags || []),
    ...policyEval.complianceTags,
    ...(Array.isArray(payload.complianceTags) ? payload.complianceTags : []),
  ])];

  const triageEntries = [makeActionEntry(actor, 'record_triage', countChars(payload), `status=${nextStatus}`, nowMs)];
  if (isAgentActor(actor)) {
    triageEntries.push(
      makeActionEntry(actor, 'policy_evaluation', 0, `policies=${policyEval.matchedPolicies.length}`, nowMs),
      makeActionEntry(actor, 'playbook_assessment', 0, `playbook=${playbookStatus}`, nowMs),
    );
    for (const q of questionsForCounsel) {
      triageEntries.push(makeActionEntry(actor, 'stage_counsel_question', countChars(q.prompt), q.id, nowMs));
    }
    for (const me of missingExhibits) {
      triageEntries.push(makeActionEntry(actor, 'flag_missing_exhibit', countChars(me), String(me), nowMs));
    }
    if (payload.extractedFields && typeof payload.extractedFields === 'object') {
      for (const k of Object.keys(payload.extractedFields).slice(0, 10)) {
        triageEntries.push(makeActionEntry(actor, 'extract_field', countChars(payload.extractedFields[k]), k, nowMs));
      }
    }
  }
  const mergedTags = [...new Set([
    ...(Array.isArray(cur.tags) ? cur.tags : []),
    ...(Array.isArray(payload.tags) ? payload.tags : []),
  ].map(normalizeTag).filter(Boolean))];

  const updated = {
    ...cur,
    matterType,
    riskLevel,
    riskTier: riskLevel,
    priority,
    status: nextStatus,
    summary,
    playbookStatus,
    tags: mergedTags,
    aiTriage,
    prepBundle,
    matchedPolicies: [...new Set([...(cur.matchedPolicies || []), ...policyEval.matchedPolicies])],
    policyHits: [...new Set([...(cur.policyHits || []), ...policyEval.matchedPolicies])],
    complianceTags,
    sensitivity: policyEval.effectiveSensitivity,
    escalationReasons: [...new Set([...(cur.escalationReasons || []), ...policyEval.reasons])],
    requireApproverRole: policyEval.requireApproverRole,
    promptInjectionHit: Boolean(cur.promptInjectionHit || policyEval.promptInjectionHit),
    blockAutoReply: Boolean(cur.blockAutoReply || policyEval.blockAutoReply),
    agentActions: [...(cur.agentActions || []), ...triageEntries],
    updatedAt: nowIso,
  };

  await ctx.db.write(`matters/${cur.id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.triaged',
    summary: `Triage recorded for ${cur.matterNumber}: ${matterType}, risk=${riskLevel}, playbook=${playbookStatus}, status=${nextStatus}`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    policyIds: updated.matchedPolicies,
    complianceTags: updated.complianceTags,
    sensitivity: updated.sensitivity,
  });

  return { ok: true, matter: enrichMatterForView(updated) };
}

export async function attachMatterRedline(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const rawFlags = Array.isArray(payload.flags) ? payload.flags : Array.isArray(payload.items) ? payload.items : [];
  const createdItems = rawFlags.map((item, i) => ({
    id: item.id || `rl_${crypto.randomUUID().slice(0, 8)}`,
    clause: String(item.clause || item.section || `Flag ${i + 1}`),
    currentText: String(item.currentText || item.quote || ''),
    proposedText: String(item.proposedText || item.proposal || ''),
    fallbackText: String(item.fallbackText || ''),
    reason: String(item.reason || item.rationale || ''),
    severity: normalizeRisk(item.severity || item.risk || 'medium'),
    sourceQuote: String(item.sourceQuote || item.quote || ''),
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    createdAt: nowIso,
  }));

  const redlinePackage = {
    sourceDoc: String(payload.sourceDoc || ''),
    proposedDoc: String(payload.proposedDoc || ''),
    memoDoc: String(payload.memoDoc || ''),
    commentsCount: Number(payload.commentsCount || 0),
    quotesVerified: Boolean(payload.quotesVerified),
    diffSummary: String(payload.diffSummary || ''),
    attachedAt: nowIso,
    attachedBy: actor?.email || 'agent',
  };

  const driveDocIds = Array.from(
    new Set([...(cur.driveDocIds || []), redlinePackage.sourceDoc, redlinePackage.proposedDoc, redlinePackage.memoDoc].filter(Boolean)),
  );

  const prepBundle = {
    ...(cur.prepBundle || {}),
    redlinePackage,
    updatedAt: nowIso,
  };

  const redlineEntries = [makeActionEntry(actor, 'attach_redline', countChars(payload), `quotesVerified=${redlinePackage.quotesVerified}`, nowMs)];
  if (isAgentActor(actor)) {
    for (const item of createdItems) {
      redlineEntries.push(makeActionEntry(actor, 'stage_redline_flag', countChars(item.reason) + countChars(item.sourceQuote), item.clause, nowMs));
    }
    const cappedComments = Math.min(10, Math.max(0, redlinePackage.commentsCount || 0));
    for (let c = 0; c < cappedComments; c += 1) {
      redlineEntries.push(makeActionEntry(actor, 'anchor_doc_comment', 0, `comment=${c + 1}`, nowMs));
    }
    if (redlinePackage.quotesVerified) {
      redlineEntries.push(makeActionEntry(actor, 'quotes_verified', 0, 'verbatim_ok', nowMs));
    }
  }
  const updated = {
    ...cur,
    redlines: [...(cur.redlines || []), ...createdItems],
    driveDocIds,
    prepBundle,
    status: cur.status === 'new' || cur.status === 'agent_preparing' ? 'needs_counsel' : cur.status,
    agentActions: [...(cur.agentActions || []), ...redlineEntries],
    updatedAt: nowIso,
  };

  await ctx.db.write(`matters/${cur.id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.redline_attached',
    summary: `Attached redline package on ${cur.matterNumber} (flags=${createdItems.length}, quotesVerified=${redlinePackage.quotesVerified})`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    meta: { count: createdItems.length, quotesVerified: redlinePackage.quotesVerified, driveDocIds },
  });

  return { ok: true, matter: enrichMatterForView(updated), redlinePackage };
}

export async function saveMatterDraft(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const body = String(payload.body || '');
  const subject = String(payload.subject || `Re: [${cur.matterNumber}] ${cur.subject}`);
  const intakeAddress = await resolveIntakeAddress(ctx);
  const policyEval = evaluateLegalPolicies({ matter: cur, subject, draftBody: body });

  const prevRev = Number(cur.activeDraft?.revision || cur.drafts?.length || 0);
  const draft = {
    id: crypto.randomUUID(),
    revision: prevRev + 1,
    kind: String(payload.kind || 'external_reply'),
    from: String(payload.from || intakeAddress),
    to: String(payload.to || cur.counterpartyEmail || cur.requesterEmail || ''),
    cc: String(payload.cc || ''),
    subject,
    body,
    rationale: String(payload.rationale || ''),
    counselOptions: Array.isArray(payload.counselOptions) ? payload.counselOptions : null,
    status: 'pending_approval',
    approvedBy: null,
    approvedAt: null,
    policyHits: policyEval.matchedPolicies,
    commitmentHit: policyEval.commitmentHit,
    createdBy: actor?.email || 'agent',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  let prepBundle = cur.prepBundle || {};
  if (Array.isArray(payload.counselOptions) && payload.counselOptions.length) {
    const existingQs = Array.isArray(prepBundle.questionsForCounsel) ? prepBundle.questionsForCounsel : [];
    const draftQ = {
      id: `q_draft_rev_${draft.revision}`,
      prompt: payload.rationale || `Approve outbound draft revision ${draft.revision}?`,
      options: payload.counselOptions,
      selectedOptionId: null,
      decidedBy: null,
      decidedAt: null,
    };
    prepBundle = { ...prepBundle, questionsForCounsel: [...existingQs, draftQ], updatedAt: nowIso };
  }

  const draftEntries = [makeActionEntry(actor, 'save_draft', countChars(body) + countChars(subject), `rev=${draft.revision}`, nowMs)];
  if (isAgentActor(actor)) {
    draftEntries.push(makeActionEntry(actor, 'draft_policy_screen', 0, `hits=${policyEval.matchedPolicies.length}`, nowMs));
    for (const opt of payload.counselOptions || []) {
      draftEntries.push(makeActionEntry(actor, 'stage_counsel_option', countChars(opt?.label), String(opt?.id || ''), nowMs));
    }
  }
  const updated = {
    ...cur,
    activeDraft: draft,
    latestDraft: draft,
    drafts: [...(cur.drafts || []), draft],
    prepBundle,
    status: cur.status === 'quarantine' ? 'quarantine' : 'needs_counsel',
    matchedPolicies: [...new Set([...(cur.matchedPolicies || []), ...policyEval.matchedPolicies])],
    complianceTags: [...new Set([...(cur.complianceTags || []), ...policyEval.complianceTags])],
    blockAutoReply: Boolean(cur.blockAutoReply || policyEval.blockAutoReply),
    agentActions: isAgentActor(actor) ? [...(cur.agentActions || []), ...draftEntries] : cur.agentActions || [],
    humanActions: isHumanActor(actor) ? [...(cur.humanActions || []), ...draftEntries] : cur.humanActions || [],
    updatedAt: nowIso,
  };

  await ctx.db.write(`matters/${cur.id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.draft_saved',
    summary: `Draft rev ${draft.revision} saved (pending_approval) for ${cur.matterNumber}`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    policyIds: policyEval.matchedPolicies,
    complianceTags: policyEval.complianceTags,
  });

  return { ok: true, draft, matter: enrichMatterForView(updated) };
}

export async function sendMatterReply(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const intakeAddress = await resolveIntakeAddress(ctx);
  const watchedMailbox = await resolveWatchedMailbox(ctx);

  const active = cur.activeDraft || cur.latestDraft || null;
  const body = String(payload.useDraft ? (active?.body || '') : (payload.body || active?.body || '')).trim();
  const subject = String(payload.subject || active?.subject || `Re: [${cur.matterNumber}] ${cur.subject}`);
  const to = String(payload.to || active?.to || cur.counterpartyEmail || cur.requesterEmail || '').trim();
  const cc = String(payload.cc || active?.cc || '').trim();

  if (!body || !to) {
    return { error: 'Both recipient (to) and body are required to send a reply', status: 400 };
  }

  const requiredRole = cur.requireApproverRole === 'admin' ? 'admin' : 'counsel';
  const humanApprover =
    actor?.role === 'admin' || (actor?.role === 'counsel' && requiredRole !== 'admin')
      ? actor.email
      : (active?.status === 'approved' && active?.approvedBy && (payload.useDraft || body === active.body))
        ? active.approvedBy
        : null;

  if (!humanApprover) {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'matter.reply_blocked',
      summary: `Blocked unapproved outbound reply on ${cur.matterNumber} by ${actor?.email || 'unknown'} (requires ${requiredRole} approval)`,
      actor,
      matterId: cur.id,
      matterNumber: cur.matterNumber,
      complianceTags: ['HUMAN_APPROVAL_REQUIRED'],
    });
    return {
      error: `External legal replies require explicit human ${requiredRole} approval before sending.`,
      code: 'APPROVAL_REQUIRED',
      status: 403,
    };
  }

  const policyEval = evaluateLegalPolicies({ matter: cur, subject, draftBody: body });
  if (cur.promptInjectionHit && !payload.confirmSecurityOverride && actor?.role !== 'admin') {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'matter.reply_policy_blocked',
      summary: `Blocked reply on prompt-injection quarantined matter ${cur.matterNumber}`,
      actor,
      matterId: cur.id,
      matterNumber: cur.matterNumber,
      complianceTags: ['security:prompt_injection_flagged'],
    });
    return { error: 'Matter is quarantined for suspected prompt injection; Admin override required.', code: 'POLICY_BLOCKED', status: 403 };
  }

  if (policyEval.commitmentHit && actor?.role !== 'admin' && actor?.role !== 'counsel') {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'matter.reply_policy_blocked',
      summary: `Policy blocked autonomous commitment language on ${cur.matterNumber}`,
      actor,
      matterId: cur.id,
      matterNumber: cur.matterNumber,
      policyIds: policyEval.matchedPolicies,
      complianceTags: policyEval.complianceTags,
    });
    return { error: 'Outbound text contains commitment language; requires human counsel send.', code: 'POLICY_BLOCKED', status: 403 };
  }

  const outboxMode = cur.isSimulation ? 'ledger' : 'auto';
  const sendRes = await ctx.workspace.sendReply(watchedMailbox, {
    original: { threadId: cur.gmailThreadId || undefined, subject: cur.subject },
    body,
    from: payload.from || intakeAddress,
    to,
    cc,
    subject,
    outboxMode,
  });

  const interactionId = crypto.randomUUID();
  await ctx.db.write(`interactions/${interactionId}`, {
    id: interactionId,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    kind: 'outbound_reply',
    direction: 'outbound',
    channel: 'email',
    from: sendRes.from || intakeAddress,
    fromEmail: sendRes.from || intakeAddress,
    to,
    toEmail: to,
    subject: sendRes.subject || subject,
    body,
    textBody: body,
    approvedBy: humanApprover,
    deliveryTransport: sendRes.deliveryTransport,
    gmailMessageId: sendRes.id || '',
    isSimulation: Boolean(cur.isSimulation),
    createdAt: nowIso,
  });

  const sentDraft = active
    ? { ...active, status: 'sent', sentAt: nowIso, sentBy: actor?.email || humanApprover }
    : null;

  const requestedStatus = payload.nextStatus ? normalizeMatterStatus(payload.nextStatus) : null;
  const nextStatus = requestedStatus || (payload.close ? 'closed' : 'counterparty_waiting');
  const entry = makeActionEntry(
    actor,
    'send_reply',
    isAgentActor(actor) ? 0 : (payload.useDraft ? 0 : countChars(body)),
    `transport=${sendRes.deliveryTransport}`,
    nowMs,
  );

  const updated = {
    ...cur,
    activeDraft: sentDraft,
    latestDraft: sentDraft,
    status: nextStatus,
    closedAt: nextStatus === 'closed' ? nowIso : cur.closedAt,
    ...(nextStatus === 'closed' ? { resolution: payload.resolution || cur.resolution || 'completed' } : {}),
    humanActions: (!payload.internalDispatch && isHumanActor(actor)) ? [...(cur.humanActions || []), entry] : cur.humanActions || [],
    agentActions: isAgentActor(actor) ? [...(cur.agentActions || []), entry] : cur.agentActions || [],
    updatedAt: nowIso,
  };

  await ctx.db.write(`matters/${cur.id}`, updated);
  let waivedObligationIds = [];
  if (
    updated.status === 'closed'
    && ['no_action_needed', 'duplicate'].includes(updated.resolution)
    && (cur.status !== 'closed' || cur.resolution !== updated.resolution)
  ) {
    const cascaded = await cascadeObligationsOnMatterClose(ctx, updated, actor, { resolution: updated.resolution });
    waivedObligationIds = cascaded.waivedIds;
  }
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.reply_sent',
    summary: `Outbound reply dispatched for ${cur.matterNumber} to ${to} (${sendRes.deliveryTransport}, approvedBy=${humanApprover})`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    gmailMessageId: sendRes.id || '',
    policyIds: policyEval.matchedPolicies,
    complianceTags: [...policyEval.complianceTags, 'COUNSEL_APPROVED'],
    meta: { deliveryTransport: sendRes.deliveryTransport, approvedBy: humanApprover },
  });

  return {
    ok: true,
    matter: enrichMatterForView(updated),
    sentMessageId: sendRes.id,
    deliveryTransport: sendRes.deliveryTransport,
    ...(waivedObligationIds.length ? { waivedObligationIds } : {}),
  };
}

export async function addMatterNote(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const body = String(payload.body || '').trim();
  if (!body) return { error: 'Note body is required', status: 400 };

  const interactionId = crypto.randomUUID();
  const note = {
    id: interactionId,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    kind: 'internal_note',
    direction: 'internal_note',
    channel: 'note',
    from: actor?.email || 'unknown',
    fromEmail: actor?.email || 'unknown',
    authorEmail: actor?.email || 'unknown',
    to: '',
    subject: String(payload.title || 'Internal Legal Note'),
    body,
    textBody: body,
    isSimulation: Boolean(cur.isSimulation),
    createdAt: nowIso,
  };
  await ctx.db.write(`interactions/${interactionId}`, note);

  const entry = makeActionEntry(actor, 'add_note', countChars(body), '', nowMs);
  const updated = {
    ...cur,
    humanActions: isHumanActor(actor) ? [...(cur.humanActions || []), entry] : cur.humanActions || [],
    agentActions: isAgentActor(actor) ? [...(cur.agentActions || []), entry] : cur.agentActions || [],
    updatedAt: nowIso,
  };
  await ctx.db.write(`matters/${cur.id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.note_added',
    summary: `Internal note added to ${cur.matterNumber}`,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
  });
  if (!isAgentActor(actor) && (payload.wakeAgent || /@(?:legal|paraclete)\b/i.test(body))) {
    await wakeParacleteAgent(ctx, {
      eventKey: `counsel_note_${cur.matterNumber}_${nowMs}`,
      title: `Counsel note on ${cur.matterNumber}`,
      entityId: cur.id,
      entityNumber: cur.matterNumber,
      portalPath: `/matters/${cur.id}`,
      summaryLine: `${actor?.email || 'counsel'}: ${body.slice(0, 140)}`,
      instruction: `Human counsel left an internal note mentioning you on ${cur.matterNumber} (${cur.id}): "${body}". Review the updated instructions and update the Legal Desk triage/draft via legal-triage / legal-draft.`,
      meta: { matterId: cur.id, matterNumber: cur.matterNumber, isSimulation: cur.isSimulation },
    }).catch(() => {});
  }
  return { ok: true, note, matter: enrichMatterForView(updated, nowMs) };
}

export async function decideMatterQuestion(ctx, id, payload, actor) {
  const cur = await findMatter(ctx.db, id);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  if (actor?.role !== 'counsel' && actor?.role !== 'admin') {
    return { error: 'Only counsel or admin may record binding legal decisions', status: 403 };
  }

  let updated = { ...cur, updatedAt: nowIso };
  let summary = `Decision recorded on ${cur.matterNumber}`;
  const active = cur.activeDraft || cur.latestDraft || null;

  let customChars = countChars(payload.comment || '');
  if (payload.decision === 'approve_draft' && active) {
    const nextBody = typeof payload.editedBody === 'string' && payload.editedBody.trim() ? payload.editedBody.trim() : active.body;
    const nextSubject = typeof payload.editedSubject === 'string' && payload.editedSubject.trim() ? payload.editedSubject.trim() : active.subject;
    customChars += computeEditDeltaChars(active.body, nextBody);
    const approved = { ...active, body: nextBody, subject: nextSubject, status: 'approved', approvedBy: actor.email, approvedAt: nowIso };
    updated.activeDraft = approved;
    updated.latestDraft = approved;
    summary = `Approved outbound draft rev ${approved.revision || 1} on ${cur.matterNumber}`;
  } else if (payload.decision === 'reject_draft' && active) {
    const rejected = { ...active, status: 'rejected', rejectedBy: actor.email, rejectedAt: nowIso };
    updated.activeDraft = rejected;
    updated.latestDraft = rejected;
    updated.status = 'agent_preparing';
    summary = `Rejected draft rev ${rejected.revision || 1} on ${cur.matterNumber}`;
  } else if (payload.decision === 'redline_decision' && payload.redlineId) {
    const decisionStatus = payload.status === 'rejected' ? 'rejected' : 'accepted';
    updated.redlines = (cur.redlines || []).map((r) =>
      r.id === payload.redlineId ? { ...r, status: decisionStatus, decidedBy: actor.email, decidedAt: nowIso } : r,
    );
    summary = `Redline ${payload.redlineId} ${decisionStatus} on ${cur.matterNumber}`;
  } else if (payload.decision === 'redline_decision_all') {
    const decisionStatus = payload.status === 'rejected' ? 'rejected' : 'accepted';
    let changedCount = 0;
    updated.redlines = (cur.redlines || []).map((r) => {
      if (r.status && r.status !== 'pending') return r;
      changedCount += 1;
      return { ...r, status: decisionStatus, decidedBy: actor.email, decidedAt: nowIso };
    });
    summary = `Marked ${changedCount} pending redline(s) ${decisionStatus} on ${cur.matterNumber}`;
  } else if (payload.decision === 'reopen') {
    updated.status = 'needs_counsel';
    updated.closedAt = null;
    updated.resolution = null;
    summary = `Reopened ${cur.matterNumber}`;
  } else if (payload.questionId && payload.optionId && cur.prepBundle?.questionsForCounsel) {
    let selectedOption = null;
    const questions = cur.prepBundle.questionsForCounsel.map((q) => {
      if (q.id !== payload.questionId) return q;
      selectedOption = (q.options || []).find((o) => o.id === payload.optionId) || null;
      return { ...q, selectedOptionId: payload.optionId, decidedBy: actor.email, decidedAt: nowIso };
    });
    updated.prepBundle = { ...cur.prepBundle, questionsForCounsel: questions };
    if (selectedOption?.action === 'approve_draft' && active) {
      const approved = { ...active, status: 'approved', approvedBy: actor.email, approvedAt: nowIso };
      updated.activeDraft = approved;
      updated.latestDraft = approved;
    }
    summary = `Answered question ${payload.questionId} -> ${payload.optionId} on ${cur.matterNumber}`;
  } else if (payload.decision === 'quarantine') {
    updated.status = 'quarantine';
    summary = `Quarantined ${cur.matterNumber}`;
  } else if (payload.decision === 'close') {
    updated.status = 'closed';
    updated.closedAt = nowIso;
    updated.resolution = payload.resolution || 'completed';
    summary = `Closed ${cur.matterNumber}`;
  } else {
    return { error: 'Unsupported decision payload', status: 400 };
  }

  // 1-click counsel decision counts 1 human action and only explicitly typed/edited chars (0 for pure click).
  const entry = makeActionEntry(actor, `decision:${payload.decision || payload.questionId}`, customChars, summary, nowMs);
  updated.humanActions = [...(cur.humanActions || []), entry];

  await ctx.db.write(`matters/${cur.id}`, updated);
  let waivedObligationIds = [];
  if (
    updated.status === 'closed'
    && ['no_action_needed', 'duplicate'].includes(updated.resolution)
    && (cur.status !== 'closed' || cur.resolution !== updated.resolution)
  ) {
    const cascaded = await cascadeObligationsOnMatterClose(ctx, updated, actor, { resolution: updated.resolution });
    waivedObligationIds = cascaded.waivedIds;
  }
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'matter.counsel_decision',
    summary,
    actor,
    matterId: cur.id,
    matterNumber: cur.matterNumber,
    complianceTags: ['COUNSEL_DECISION'],
    meta: { payload },
  });

  let promotedPrecedent = null;
  let submittedPrecedentCandidate = null;
  if (payload.saveAsPrecedent || payload.precedent) {
    const p = typeof payload.precedent === 'object' && payload.precedent ? payload.precedent : {};
    const qText = String(p.question || cur.subject || '').trim();
    const aText = String(p.approvedAnswer || p.answer || updated.activeDraft?.body || cur.prepBundle?.executiveSummary || '').trim();
    if (qText && aText) {
      const submissionRes = await submitPrecedentCandidate(ctx, {
        category: p.category || (cur.matterType === 'dsar' || cur.matterType === 'dpa' ? 'privacy' : 'legal'),
        topic: p.topic || cur.matterType || '',
        question: qText,
        approvedAnswer: aText,
        fallbackPosition: p.fallbackPosition || '',
        sourceDocIds: (cur.driveDocIds || []).filter(Boolean),
        sourceOrigin: 'counsel_approved',
        sourceRef: cur.matterNumber,
        approvedBy: actor.email,
        verifiedAt: nowIso,
        redactTerms: [cur.counterparty, cur.requesterName].filter(Boolean),
        isSimulation: Boolean(cur.isSimulation),
      }).catch(() => null);

      if (submissionRes?.mode === 'submitted_to_hub' && submissionRes.submission) {
        submittedPrecedentCandidate = submissionRes.submission;
        await recordAuditEvent(ctx, {
          traceId: newTraceId(),
          action: 'knowledge.submission_sent',
          summary: `Submitted precedent candidate from ${cur.matterNumber} to Knowledge Desk (${submittedPrecedentCandidate.submissionNumber || submittedPrecedentCandidate.id})`,
          actor,
          matterId: cur.id,
          matterNumber: cur.matterNumber,
          meta: {
            submissionId: submittedPrecedentCandidate.id,
            submissionNumber: submittedPrecedentCandidate.submissionNumber || '',
          },
        });
      } else if (submissionRes?.precedent) {
        promotedPrecedent = submissionRes.precedent;
        await recordAuditEvent(ctx, {
          traceId: newTraceId(),
          action: 'knowledge.precedent_promoted',
          summary: `Promoted approved answer from ${cur.matterNumber} into Company Precedent ${promotedPrecedent.id}`,
          actor,
          matterId: cur.id,
          matterNumber: cur.matterNumber,
          meta: { precedentId: promotedPrecedent.id, category: promotedPrecedent.category },
        });
      }
    }
  }

  let sendResult = null;
  if (payload.sendImmediately && updated.activeDraft?.approvedBy) {
    const res = await sendMatterReply(ctx, cur.id, { useDraft: true, close: Boolean(payload.close), internalDispatch: true }, actor);
    if (res && !res.error) {
      return {
        ok: true,
        matter: res.matter,
        sendResult: res,
        ...(promotedPrecedent ? { promotedPrecedent } : {}),
        ...(submittedPrecedentCandidate ? { submittedPrecedentCandidate } : {}),
      };
    }
  } else if (payload.wakeAgent) {
    await wakeParacleteAgent(ctx, {
      eventKey: `counsel_dec_${cur.matterNumber}_${nowMs}`,
      title: `Counsel decision on ${cur.matterNumber}`,
      entityId: cur.id,
      entityNumber: cur.matterNumber,
      portalPath: `/matters/${cur.id}`,
      summaryLine: `${actor.email}: ${summary}`,
      instruction: `Human counsel recorded 1-click decision on ${cur.matterNumber} (${cur.id}): ${summary}. Proceed accordingly.`,
      meta: { matterId: cur.id, matterNumber: cur.matterNumber, isSimulation: cur.isSimulation },
    }).catch(() => {});
  }

  return {
    ok: true,
    matter: enrichMatterForView(updated),
    sendResult,
    ...(waivedObligationIds.length ? { waivedObligationIds } : {}),
    ...(promotedPrecedent ? { promotedPrecedent } : {}),
    ...(submittedPrecedentCandidate ? { submittedPrecedentCandidate } : {}),
  };
}

export async function cleanupSimulationData(ctx, actor) {
  const collections = ['matters', 'interactions', 'obligations'];
  const deleted = {};
  for (const col of collections) {
    const docs = await ctx.db.listCollection(col);
    let count = 0;
    for (const d of docs) {
      if (d?.isSimulation === true || /^SIM-MAT-/i.test(d?.matterNumber || '')) {
        await ctx.db.remove(`${col}/${d.id}`);
        count += 1;
      }
    }
    deleted[col] = count;
  }
  const kbDeleted = await cleanupSimulationKnowledge(ctx).catch(() => ({ company_sources: 0, company_precedents: 0 }));
  Object.assign(deleted, kbDeleted);
  await ctx.db.remove('counters/sim_matters').catch(() => {});
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'simulation.cleanup',
    summary: `Cleaned simulation entities: ${JSON.stringify(deleted)}`,
    actor,
  });
  return { ok: true, deleted };
}
