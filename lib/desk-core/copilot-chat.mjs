// lib/desk-core/copilot-chat.mjs: Slide-out Copilot chat backed by the host Paraclete
// `(default)` Firestore database (`threads`, `messages`, `work`), injecting authoritative live
// context about whichever Legal Desk matter, queue, obligations, or audit view the user has open.

import { createHash, randomBytes } from 'node:crypto';
import { findMatter, enrichMatterForView } from '../legal/matters.mjs';

export const AGENT_SENDER = 'agent';
export const MAX_MESSAGE_CHARS = 16_000;
const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;
const RECENT_FOR_SEND = 20;
const PRESENCE_SCAN = 150;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const OPEN_WORK_STATUSES = Object.freeze([
  'pending', 'planned', 'queued', 'active', 'waiting', 'awaiting_approval', 'needs_input', 'needs_review', 'blocked',
]);

const CONTEXT_TAG_RE = /^<legal_desk_context>[\s\S]*?<\/legal_desk_context>\s*/;

const clip = (text, max) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const clipMultiline = (text, max) => {
  const s = String(text ?? '').replace(/\r\n/g, '\n').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function newDocId() {
  return [...randomBytes(20)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

function isoOf(val) {
  if (val instanceof Date) return val.toISOString();
  return typeof val === 'string' && val ? val : null;
}

function senderNameOf(actor = {}) {
  return String(actor.displayName || actor.name || '').trim() || String(actor.email || 'user').split('@')[0];
}

export function copilotThreadIdFor(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) throw new Error('copilotThreadIdFor: email is required');
  return `legal-desk-${createHash('sha256').update(normalized).digest('hex').slice(0, 32)}`;
}

export function stripContextEnvelope(text) {
  return String(text ?? '').replace(CONTEXT_TAG_RE, '').trim();
}

export function earsWouldDrop(fullText, previousOwnRows, nowMs, { cooldownMs = 2000, dedupMs = 30_000, agentName = 'Agent' } = {}) {
  const key = String(fullText || '').trim().toLowerCase();
  const timed = (previousOwnRows || [])
    .map((m) => ({ m, at: Date.parse(isoOf(m.timestamp) || '') }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => b.at - a.at);

  const latest = timed[0];
  if (latest && cooldownMs > 0 && nowMs - latest.at < cooldownMs) {
    const wait = Math.max(1, Math.ceil((cooldownMs - (nowMs - latest.at)) / 1000));
    return { status: 429, message: `${agentName} takes one message at a time: try again in ${wait}s` };
  }
  const repeat = timed.find(({ m, at }) => (
    nowMs - at < dedupMs && String(m.text || '').trim().toLowerCase() === key
  ));
  if (repeat) {
    const wait = Math.max(1, Math.round((nowMs - repeat.at) / 1000));
    return { status: 409, message: `You sent this exact message ${wait}s ago. Reword it or wait a moment.` };
  }
  return null;
}

export function shapeCopilotMessage(row, agentName = 'Agent') {
  const fromAgent = row.sender === AGENT_SENDER;
  const rawText = typeof row.text === 'string' ? row.text : '';
  const visibleText = fromAgent
    ? rawText
    : (typeof row.display_text === 'string' && row.display_text.trim() ? row.display_text : stripContextEnvelope(rawText));

  return {
    id: row.id,
    from: fromAgent ? 'agent' : 'user',
    sender: typeof row.sender === 'string' ? row.sender : '',
    sender_name: row.sender_name || (fromAgent ? agentName : row.sender || ''),
    text: visibleText,
    timestamp: isoOf(row.timestamp),
    processed: row.processed === true,
    thread_id: typeof row.thread_id === 'string' && row.thread_id ? row.thread_id : null,
    view_context: row.view_context || null,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
  };
}

export async function buildViewContextBlock(ctx, rawContext = {}, actor = {}) {
  if (!rawContext || rawContext.includeContext === false || !rawContext.page) {
    return { block: '', meta: null };
  }
  const page = String(rawContext.page || '').trim().toLowerCase();
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const portalUrl = org.customDomain ? `https://${org.customDomain}` : (org.defaultUrl || '');
  const nowMs = ctx.now ? ctx.now() : Date.now();

  if (page === 'matter' && rawContext.matterId) {
    const rawMatter = await findMatter(ctx.db, String(rawContext.matterId)).catch(() => null);
    if (!rawMatter) return { block: '', meta: null };
    const m = enrichMatterForView(rawMatter, nowMs);
    const lines = [
      '<legal_desk_context>',
      `Screen: Legal Desk Matter Cockpit${portalUrl ? ` (${portalUrl}/matters/${m.id})` : ''}`,
      `Viewer: ${actor.email || 'counsel'} (${actor.role || 'counsel'})`,
      `Matter: ${m.matterNumber} (id: ${m.id}) | Type: ${m.matterType || 'advisory'}`,
      `Status: ${m.status} | Priority: ${m.priority || 'medium'} | Risk: ${m.riskLevel || 'medium'} | Playbook: ${m.playbookStatus || 'pending'}`,
      `Subject: ${clip(m.subject, 160)} | Counterparty/Requester: ${m.requester?.email || 'internal'}`,
      ...(m.aiTriage?.summary ? [`Triage summary: ${clip(m.aiTriage.summary, 350)}`] : []),
      ...(m.activeDraft?.body ? [`Active outbox draft (rev ${m.activeDraft.revision || 1}): ${clipMultiline(m.activeDraft.body, 700)}`] : []),
      `Instructions: The user is reviewing ${m.matterNumber} (${m.id}). Use legal-matters, legal-triage, legal-redline, legal-draft, legal-obligations, or legal-note with matter id ${m.id}. Assist and escalate; never give legal advice or edit shared originals.`,
      '</legal_desk_context>',
    ];
    return { block: lines.join('\n'), meta: { page: 'matter', label: `${m.matterNumber} · ${clip(m.subject, 36)}`, matterId: m.id, matterNumber: m.matterNumber } };
  }

  const lines = [
    '<legal_desk_context>',
    `Screen: Legal Desk (${page})${portalUrl ? ` (${portalUrl})` : ''}`,
    `Viewer: ${actor.email || 'counsel'} (${actor.role || 'counsel'})`,
    `Instructions: Assist with unified @legal intake, obligations, or audit inspection using legal-matters, legal-obligations, legal-policy, and legal-audit.`,
    '</legal_desk_context>',
  ];
  return { block: lines.join('\n'), meta: { page, label: String(rawContext.label || page) } };
}

export async function listCopilotMessages(ctx, actor, { before = '', since = '', limit = DEFAULT_PAGE } = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) throw Object.assign(new Error('Actor email is required'), { status: 400 });
  const threadId = copilotThreadIdFor(email);
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const agentName = org.agentName || 'Legal Advisor';

  const cap = Math.min(Math.max(Number(limit) || DEFAULT_PAGE, 1), MAX_PAGE);
  const rows = await ctx.defaultDb.query({
    collectionId: 'messages',
    filters: [
      { field: 'thread_id', op: 'EQUAL', value: threadId },
      ...(since ? [{ field: 'timestamp', op: 'GREATER_THAN', value: since }] : []),
      ...(before ? [{ field: 'timestamp', op: 'LESS_THAN', value: before }] : []),
    ],
    orderBy: { field: 'timestamp', direction: since ? 'ASCENDING' : 'DESCENDING' },
    limit: cap + 1,
  });

  const hasMore = rows.length > cap;
  const page = hasMore ? rows.slice(0, cap) : rows;
  const sorted = since ? page : [...page].reverse();
  return { thread_id: threadId, has_more: hasMore, messages: sorted.map((r) => shapeCopilotMessage(r, agentName)) };
}

export async function sendCopilotMessage(ctx, actor, { text, context = null } = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) throw Object.assign(new Error('Actor email is required'), { status: 400 });
  const visibleText = String(text ?? '').trim();
  if (!visibleText) throw Object.assign(new Error('Message text cannot be empty'), { status: 400 });
  if (visibleText.length > MAX_MESSAGE_CHARS) throw Object.assign(new Error('Message text exceeds maximum length'), { status: 400 });

  const threadId = copilotThreadIdFor(email);
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const agentName = org.agentName || 'Legal Advisor';
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const { block, meta } = await buildViewContextBlock(ctx, context || {}, actor);
  const fullText = block ? `${block}\n\n${visibleText}` : visibleText;

  const recent = await ctx.defaultDb.query({
    collectionId: 'messages',
    filters: [{ field: 'thread_id', op: 'EQUAL', value: threadId }],
    orderBy: { field: 'timestamp', direction: 'DESCENDING' },
    limit: RECENT_FOR_SEND,
  }).catch(() => []);

  const ownRows = recent.filter((m) => m.sender !== AGENT_SENDER);
  const drop = earsWouldDrop(fullText, ownRows, nowMs, { agentName });
  if (drop) throw Object.assign(new Error(drop.message), { status: drop.status });

  const senderName = senderNameOf(actor);
  const existingThread = await ctx.defaultDb.read(`threads/${threadId}`).catch(() => null);
  if (!existingThread) {
    await ctx.defaultDb.createOnly(`threads/${threadId}`, {
      channel: 'dashboard',
      user_email: email,
      user_name: senderName,
      created_at: new Date(nowMs),
      source: 'legal_desk_copilot',
    }).catch(() => {});
  }

  const msgId = newDocId();
  const record = {
    text: fullText,
    display_text: visibleText,
    timestamp: new Date(nowMs),
    processed: false,
    sender: email,
    sender_name: senderName,
    thread_id: threadId,
    attachments: [],
    source: 'legal_desk_copilot',
    ...(meta ? { view_context: meta } : {}),
  };
  await ctx.defaultDb.createOnly(`messages/${msgId}`, record);
  return {
    thread_id: threadId,
    message: shapeCopilotMessage({ ...record, id: msgId, timestamp: new Date(nowMs).toISOString() }, agentName),
  };
}

export async function readCopilotPresence(ctx, actor) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return { missions: [] };
  const threadId = copilotThreadIdFor(email);
  const rows = await ctx.defaultDb.query({
    collectionId: 'work',
    filters: [{ field: 'type', op: 'EQUAL', value: 'M' }],
    orderBy: { field: 'created_at', direction: 'DESCENDING' },
    limit: PRESENCE_SCAN,
  }).catch(() => []);

  const missions = rows
    .filter((w) => OPEN_WORK_STATUSES.includes(w.status) && w.source_meta?.address?.thread_id === threadId)
    .map((w) => ({ id: w.id, title: w.title || 'Working…', status: w.status, blocker: w.blocker || null }));
  return { missions };
}
