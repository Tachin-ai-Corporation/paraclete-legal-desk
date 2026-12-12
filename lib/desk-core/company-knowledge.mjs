// lib/desk-core/company-knowledge.mjs: Portable Company Knowledge & Precedent store shared across
// all Paraclete departmental web apps (Legal Desk, Support Desk, Finance Desk, etc.) and host
// Paraclete agents via root `(default)/company_sources` and `(default)/company_precedents`.

import { createHash } from 'node:crypto';
import { createFirestoreClient, getGcpAccessToken } from './firestore.mjs';

export const KNOWLEDGE_LAYERS = Object.freeze(['core', 'pulse']);

export const KNOWLEDGE_CATEGORIES = Object.freeze([
  'strategy',
  'product',
  'security',
  'privacy',
  'legal',
  'customer',
  'finance',
  'operations',
  'general',
]);

export const SOURCE_KINDS = Object.freeze([
  'drive_folder',
  'drive_doc',
  'drive_sheet',
  'drive_slides',
  'drive_file',
  'manual_doc',
]);

export const DEFAULT_FRESHNESS_DAYS = 180;
const DAY_MS = 86_400_000;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'are', 'was', 'were', 'have',
  'has', 'had', 'not', 'but', 'can', 'will', 'all', 'any', 'our', 'about', 'what', 'when',
  'where', 'how', 'please', 'does', 'into', 'they', 'their', 'which', 'also', 'than',
]);

function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function normalizeCategory(category, fallback = 'general') {
  const raw = String(category || '').trim().toLowerCase();
  if (!raw) return fallback;
  if (KNOWLEDGE_CATEGORIES.includes(raw)) return raw;
  if (/strat|okr|board|vision|mission|exec|all[- ]hands|company/.test(raw)) return 'strategy';
  if (/prod|arch|spec|roadmap|feature|api|platform|eng|release/.test(raw)) return 'product';
  if (/sec|soc|iso|kms|encrypt|compliance|trust|infosec/.test(raw)) return 'security';
  if (/priv|gdpr|ccpa|dsar|dpa|pii|subprocessor/.test(raw)) return 'privacy';
  if (/legal|contract|msa|nda|playbook|policy|corp|counsel|governance/.test(raw)) return 'legal';
  if (/cust|support|ticket|csat|account|onboard|helpdesk|escalation/.test(raw)) return 'customer';
  if (/fin|bill|invoic|tax|procure|budget|accounting/.test(raw)) return 'finance';
  if (/ops|oper|runbook|incident|devops|hr|people/.test(raw)) return 'operations';
  return fallback;
}

export function chunkDocumentText(text, { maxChunks = 24, maxChunkChars = 3200 } = {}) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { sha256: sha256(''), charCount: 0, headings: [], summary: '', chunks: [] };

  const lines = normalized.split('\n');
  const sections = [];
  let currentHeading = 'Overview';
  let buffer = [];

  const flush = () => {
    const body = buffer.join('\n').trim();
    if (!body) return;
    if (body.length <= maxChunkChars) {
      sections.push({ section: currentHeading, text: body });
    } else {
      for (let i = 0; i < body.length && sections.length < maxChunks; i += maxChunkChars) {
        sections.push({ section: currentHeading, text: body.slice(i, i + maxChunkChars).trim() });
      }
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = /^(?:#{1,4}\s+|(?:\d+(?:\.\d+)?)\.\s+[A-Z])(.+)$/.exec(line.trim());
    if (headingMatch && buffer.join('\n').trim().length >= 80) {
      flush();
      currentHeading = line.trim().replace(/^#+\s*/, '').slice(0, 120);
    } else if (headingMatch && buffer.length === 0) {
      currentHeading = line.trim().replace(/^#+\s*/, '').slice(0, 120);
    }
    buffer.push(line);
    if (sections.length >= maxChunks) break;
  }
  if (sections.length < maxChunks) flush();

  const chunks = sections.slice(0, maxChunks).map((s, index) => ({ index, section: s.section, text: s.text }));
  return {
    sha256: sha256(normalized),
    charCount: normalized.length,
    headings: [...new Set(chunks.map((c) => c.section).filter(Boolean))],
    summary: normalized.slice(0, 500),
    chunks,
  };
}

export function parseCsvRows(csvText) {
  const input = String(csvText || '').replace(/^\uFEFF/, '');
  if (!input.trim()) return [];
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

export function parseQaRows(rows, { defaultCategory = 'security', sourceDocId = '', sourceTitle = '', sourceRef = '' } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  let records = rows;
  if (Array.isArray(rows[0])) {
    const headers = rows[0].map((h) => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    records = rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => { if (h) obj[h] = r[idx] ?? ''; });
      return obj;
    });
  }
  const pick = (obj, keys) => {
    for (const k of keys) {
      for (const [ok, ov] of Object.entries(obj || {})) {
        const clean = ok.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        if (clean === k || clean.includes(k)) {
          const val = String(ov || '').trim();
          if (val) return val;
        }
      }
    }
    return '';
  };

  const out = [];
  for (const row of records) {
    const question = pick(row, ['question', 'prompt', 'control', 'inquiry']);
    const approvedAnswer = pick(row, ['approved_answer', 'answer', 'response', 'standard_answer', 'position']);
    if (!question || !approvedAnswer) continue;
    const rawCat = pick(row, ['category', 'domain', 'stream']);
    const topic = pick(row, ['topic', 'area', 'section', 'clause']);
    const fallbackPosition = pick(row, ['fallback', 'fallback_position', 'notes']);
    const approvedBy = pick(row, ['approved_by', 'owner', 'approver']);
    const tagsRaw = pick(row, ['tags', 'keywords']);
    out.push({
      question,
      approvedAnswer,
      category: normalizeCategory(rawCat || topic, defaultCategory),
      topic,
      fallbackPosition,
      approvedBy,
      tags: tagsRaw ? tagsRaw.split(/[,;]+/).map((t) => t.trim()).filter(Boolean) : [],
      sourceDocIds: sourceDocId ? [sourceDocId] : [],
      sourceRef: sourceRef || sourceTitle || sourceDocId || '',
    });
  }
  return out;
}

export function sanitizePrecedentText(text, { redactTerms = [] } = {}) {
  let out = String(text || '').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
  for (const term of redactTerms || []) {
    const t = String(term || '').trim();
    if (t.length < 3) continue;
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '[counterparty]');
  }
  return out.trim();
}

export function evaluateSourceFreshness(source, nowMs = Date.now()) {
  const freshnessDays = Number(source?.freshnessDays) > 0 ? Number(source.freshnessDays) : DEFAULT_FRESHNESS_DAYS;
  const stamp = source?.driveModifiedTime || source?.verifiedAt || source?.syncedAt || source?.updatedAt || source?.createdAt || '';
  const parsed = Date.parse(stamp);
  if (!Number.isFinite(parsed)) return { ageDays: null, freshnessDays, isStale: false };
  const ageDays = Math.max(0, Math.floor((nowMs - parsed) / DAY_MS));
  return { ageDays, freshnessDays, isStale: ageDays > freshnessDays };
}

export function sourceIdFromDriveId(driveId) {
  return `src_drive_${String(driveId || '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

const HUB_DISCOVERY_TTL_MS = 10 * 60_000;
const hubDiscoveryCache = new Map();

export function clearKnowledgeHubCache() {
  hubDiscoveryCache.clear();
}

export async function discoverKnowledgeHubProject({
  localProject = '',
  defaultDb = null,
  fetch = globalThis.fetch,
  getAccessToken = null,
  now = Date.now,
} = {}) {
  const cacheKey = String(localProject || '_default');
  const nowMs = typeof now === 'function' ? now() : Date.now();
  const cached = hubDiscoveryCache.get(cacheKey);
  if (cached && nowMs - cached.at < HUB_DISCOVERY_TTL_MS) return cached.value;

  let hubProject = '';
  try {
    const tokenFn = typeof getAccessToken === 'function'
      ? getAccessToken
      : () => getGcpAccessToken({ fetch });
    const token = await tokenFn();
    if (token && typeof fetch === 'function') {
      const url = `https://cloudresourcemanager.googleapis.com/v3/projects:search?query=${encodeURIComponent('labels.paraclete:knowledge-curator')}&pageSize=20`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const candidates = Array.isArray(data?.projects) ? data.projects : [];
        for (const p of candidates) {
          if (p?.lifecycleState && p.lifecycleState !== 'ACTIVE') continue;
          const pid = String(p?.projectId || '').trim();
          if (!pid || pid === localProject) continue;
          const remoteDb = typeof defaultDb?.forProject === 'function'
            ? defaultDb.forProject(pid)
            : createFirestoreClient({ projectId: pid, databaseId: '(default)' });
          const addons = await remoteDb.read('config/addons').catch(() => null);
          if (addons?.knowledge_desk?.installed === true) {
            hubProject = pid;
            break;
          }
        }
      }
    }
  } catch {
    hubProject = '';
  }

  hubDiscoveryCache.set(cacheKey, { at: nowMs, value: hubProject });
  return hubProject;
}

export async function resolveKnowledgeDb(ctx) {
  if (ctx.knowledgeDb) return { db: ctx.knowledgeDb, projectId: ctx.knowledgeDb.projectId || ctx.config?.projectId || '' };
  const [settings, addons] = await Promise.all([
    ctx.defaultDb.read('config/settings').catch(() => null),
    ctx.defaultDb.read('config/addons').catch(() => null),
  ]);
  const localProject = ctx.defaultDb?.projectId || ctx.config?.projectId || '';
  const hubFromAddons = addons?.knowledge_desk?.installed
    ? String(addons.knowledge_desk.hub_project || '').trim()
    : '';
  let hubProject = String(
    process.env.COMPANY_KNOWLEDGE_PROJECT || settings?.company_knowledge_project || hubFromAddons || '',
  ).trim();
  if (!hubProject && !ctx.disableCrossProjectClient) {
    hubProject = await discoverKnowledgeHubProject({
      localProject,
      defaultDb: ctx.defaultDb,
      fetch: ctx.fetch || globalThis.fetch,
      getAccessToken: ctx.getAccessToken,
      now: ctx.now,
    });
  }
  if (hubProject && hubProject !== localProject && !ctx.disableCrossProjectClient) {
    const remoteDb = typeof ctx.defaultDb?.forProject === 'function'
      ? ctx.defaultDb.forProject(hubProject)
      : createFirestoreClient({ projectId: hubProject, databaseId: '(default)' });
    return {
      db: remoteDb,
      projectId: hubProject,
    };
  }
  return { db: ctx.defaultDb, projectId: localProject };
}

export async function upsertCompanySource(ctx, input = {}) {
  const title = String(input.title || '').trim();
  if (!title) throw Object.assign(new Error('title is required'), { status: 400 });
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const id = String(
    input.id || (input.driveId ? sourceIdFromDriveId(input.driveId) : `src_${sha256(`${title}|${input.kind || 'manual_doc'}`).slice(0, 12)}`),
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_sources/${id}`).catch(() => null);
  const content = input.content !== undefined ? String(input.content) : (existing?.content || '');
  const chunked = input.kind === 'drive_folder'
    ? { sha256: existing?.sha256 || '', charCount: 0, headings: [], summary: String(input.summary || existing?.summary || ''), chunks: [] }
    : chunkDocumentText(content);

  const kind = SOURCE_KINDS.includes(input.kind) ? input.kind : (existing?.kind || (input.driveId ? 'drive_doc' : 'manual_doc'));
  const record = {
    id,
    kind,
    title,
    category: normalizeCategory(input.category || existing?.category || title),
    driveId: String(input.driveId ?? existing?.driveId ?? ''),
    parentFolderId: String(input.parentFolderId ?? existing?.parentFolderId ?? ''),
    webViewLink: String(input.webViewLink ?? existing?.webViewLink ?? ''),
    mimeType: String(input.mimeType ?? existing?.mimeType ?? ''),
    syncMode: String(input.syncMode ?? existing?.syncMode ?? (input.importQa ? 'qa_sheet' : 'doc')),
    status: input.status || 'active',
    freshnessDays: Number(input.freshnessDays) > 0 ? Number(input.freshnessDays) : (existing?.freshnessDays || DEFAULT_FRESHNESS_DAYS),
    tags: Array.isArray(input.tags) ? input.tags.map(String) : (existing?.tags || []),
    summary: input.summary !== undefined ? String(input.summary) : chunked.summary,
    headings: chunked.headings,
    chunks: chunked.chunks,
    charCount: chunked.charCount,
    sha256: chunked.sha256,
    driveModifiedTime: String(input.driveModifiedTime ?? existing?.driveModifiedTime ?? ''),
    syncedAt: input.syncedAt || nowIso,
    verifiedAt: input.verifiedAt || existing?.verifiedAt || nowIso,
    syncedBy: String(input.syncedBy || existing?.syncedBy || 'system'),
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_sources/${id}`, record);
  return { ...record, ...evaluateSourceFreshness(record, nowMs) };
}

export async function getCompanySource(ctx, id) {
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const doc = await db.read(`company_sources/${id}`);
  if (!doc) return null;
  return { ...doc, id: doc.id || id, ...evaluateSourceFreshness(doc, nowMs) };
}

export async function listCompanySources(ctx, { category = '', includeArchived = false } = {}) {
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const rows = await db.listCollection('company_sources', { pageSize: 300 }).catch(() => []);
  const normCat = category ? normalizeCategory(category) : '';
  return rows
    .filter((r) => includeArchived || r.status !== 'archived')
    .filter((r) => !normCat || r.category === normCat)
    .map((r) => ({ ...r, ...evaluateSourceFreshness(r, nowMs) }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export async function archiveCompanySource(ctx, id) {
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const cur = await db.read(`company_sources/${id}`);
  if (!cur) return null;
  const updated = { ...cur, status: 'archived', updatedAt: new Date(nowMs).toISOString() };
  await db.write(`company_sources/${id}`, updated);
  return updated;
}

export async function upsertCompanyPrecedent(ctx, input = {}) {
  const rawQuestion = String(input.question || '').trim();
  const rawAnswer = String(input.approvedAnswer || input.answer || '').trim();
  if (!rawQuestion || !rawAnswer) {
    throw Object.assign(new Error('question and approvedAnswer are required'), { status: 400 });
  }
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const redactTerms = Array.isArray(input.redactTerms) ? input.redactTerms : [];
  const question = sanitizePrecedentText(rawQuestion, { redactTerms });
  const approvedAnswer = sanitizePrecedentText(rawAnswer, { redactTerms });
  const id = String(
    input.id || `prec_${sha256(`${question}|${input.category || 'general'}`).slice(0, 12)}`,
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_precedents/${id}`).catch(() => null);
  const record = {
    id,
    category: normalizeCategory(input.category || existing?.category || question),
    topic: String(input.topic ?? existing?.topic ?? ''),
    question,
    approvedAnswer,
    fallbackPosition: sanitizePrecedentText(input.fallbackPosition ?? existing?.fallbackPosition ?? '', { redactTerms }),
    sourceDocIds: Array.isArray(input.sourceDocIds) ? [...new Set(input.sourceDocIds.filter(Boolean))] : (existing?.sourceDocIds || []),
    sourceOrigin: String(input.sourceOrigin || existing?.sourceOrigin || 'manual'),
    sourceRef: String(input.sourceRef || existing?.sourceRef || ''),
    approvedBy: String(input.approvedBy || existing?.approvedBy || 'counsel'),
    verifiedAt: input.verifiedAt || nowIso,
    tags: Array.isArray(input.tags) ? input.tags.map(String) : (existing?.tags || []),
    status: input.status || 'active',
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_precedents/${id}`, record);
  return record;
}

export async function listCompanyPrecedents(ctx, { category = '', includeRetired = false } = {}) {
  const { db } = await resolveKnowledgeDb(ctx);
  const rows = await db.listCollection('company_precedents', { pageSize: 300 }).catch(() => []);
  const normCat = category ? normalizeCategory(category) : '';
  return rows
    .filter((r) => includeRetired || r.status !== 'retired')
    .filter((r) => !normCat || r.category === normCat)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export async function retireCompanyPrecedent(ctx, id, { reason = '' } = {}) {
  const { db } = await resolveKnowledgeDb(ctx);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const cur = await db.read(`company_precedents/${id}`);
  if (!cur) return null;
  const updated = { ...cur, status: 'retired', retiredReason: String(reason || '').trim(), updatedAt: new Date(nowMs).toISOString() };
  await db.write(`company_precedents/${id}`, updated);
  return updated;
}

function tokenizeQuery(query) {
  const raw = String(query || '').toLowerCase().split(/[^a-z0-9_.-]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return [...new Set(raw)];
}

function scoreTextOverlap(text, terms, fullLower) {
  if (!text) return 0;
  const hay = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (hay.includes(term)) score += term.length >= 5 ? 3 : 2;
  }
  if (fullLower.length >= 6 && hay.includes(fullLower)) score += 6;
  return score;
}

export async function searchCompanyKnowledge(ctx, { query = '', category = '', kind = 'all', limit = 8 } = {}) {
  const qStr = String(query || '').trim();
  const terms = tokenizeQuery(qStr);
  const fullLower = qStr.toLowerCase();
  const wantSources = kind === 'all' || kind === 'sources' || kind === 'source';
  const wantPrecedents = kind === 'all' || kind === 'precedents' || kind === 'precedent';

  const [sources, precedents] = await Promise.all([
    wantSources ? listCompanySources(ctx, { category }) : [],
    wantPrecedents ? listCompanyPrecedents(ctx, { category }) : [],
  ]);

  const hits = [];

  for (const p of precedents) {
    const titleScore = scoreTextOverlap(`${p.topic} ${p.question} ${(p.tags || []).join(' ')}`, terms, fullLower) * 1.5;
    const answerScore = scoreTextOverlap(`${p.approvedAnswer} ${p.fallbackPosition}`, terms, fullLower);
    const total = terms.length === 0 ? 1 : titleScore + answerScore;
    if (terms.length > 0 && total <= 0) continue;
    hits.push({
      hitType: 'precedent',
      id: p.id,
      driveId: '',
      webViewLink: '',
      title: p.question,
      category: p.category,
      section: p.topic || p.category,
      snippet: `${p.approvedAnswer}${p.fallbackPosition ? ` | Fallback: ${p.fallbackPosition}` : ''}`.slice(0, 600),
      score: Number((total + 1.5).toFixed(2)),
      isStale: false,
      ageDays: 0,
      approvedBy: p.approvedBy || '',
      verifiedAt: p.verifiedAt || '',
      fallbackPosition: p.fallbackPosition || '',
      sourceDocIds: p.sourceDocIds || [],
      sourceRef: p.sourceRef || '',
    });
  }

  for (const s of sources) {
    if (s.kind === 'drive_folder') continue;
    const metaScore = scoreTextOverlap(`${s.title} ${(s.headings || []).join(' ')} ${(s.tags || []).join(' ')} ${s.summary}`, terms, fullLower) * 1.3;
    let bestChunk = { section: s.headings?.[0] || 'Summary', text: s.summary || '' };
    let bestChunkScore = 0;
    for (const chunk of s.chunks || []) {
      const sc = scoreTextOverlap(`${chunk.section} ${chunk.text}`, terms, fullLower);
      if (sc > bestChunkScore) {
        bestChunkScore = sc;
        bestChunk = chunk;
      }
    }
    const total = terms.length === 0 ? 1 : metaScore + bestChunkScore;
    if (terms.length > 0 && total <= 0) continue;
    const adjusted = s.isStale ? total * 0.85 : total;
    hits.push({
      hitType: 'source',
      id: s.id,
      driveId: s.driveId || '',
      webViewLink: s.webViewLink || '',
      title: s.title,
      category: s.category,
      section: bestChunk.section || 'Overview',
      snippet: String(bestChunk.text || s.summary || '').slice(0, 650),
      score: Number(adjusted.toFixed(2)),
      isStale: Boolean(s.isStale),
      ageDays: s.ageDays ?? null,
      approvedBy: '',
      verifiedAt: s.verifiedAt || s.syncedAt || '',
      fallbackPosition: '',
      sourceDocIds: s.driveId ? [s.driveId] : [],
      sourceRef: s.driveId ? `drive:${s.driveId}` : s.id,
    });
  }

  return hits
    .sort((a, b) => b.score - a.score || (a.hitType === 'precedent' ? -1 : 1))
    .slice(0, Math.max(1, Math.min(Number(limit) || 8, 50)));
}

export async function syncWorkspaceDriveTarget(ctx, {
  mailbox,
  target,
  category = '',
  freshnessDays = DEFAULT_FRESHNESS_DAYS,
  importQa = false,
  force = false,
  isSimulation = false,
  actor = 'system',
}) {
  if (!ctx.workspace?.getDriveFileMeta) {
    throw Object.assign(new Error('Workspace Drive client is unavailable'), { status: 500 });
  }
  const rootMeta = await ctx.workspace.getDriveFileMeta(mailbox, target);
  const { db } = await resolveKnowledgeDb(ctx);
  const syncedSources = [];
  const skipped = [];
  const errors = [];
  let importedPrecedents = 0;

  const processFile = async (rawMeta, parentFolderId = '', inheritedCategory = '') => {
    let meta = rawMeta;
    if (meta.mimeType === SHORTCUT_MIME && meta.shortcutDetails?.targetId) {
      meta = await ctx.workspace.getDriveFileMeta(mailbox, meta.shortcutDetails.targetId);
    }
    const id = sourceIdFromDriveId(meta.id);
    const resolvedCategory = normalizeCategory(inheritedCategory || meta.name);
    const isQa = Boolean(importQa) && meta.mimeType === SHEET_MIME;

    if (!force) {
      const existing = await db.read(`company_sources/${id}`).catch(() => null);
      if (
        existing
        && existing.driveModifiedTime
        && existing.driveModifiedTime === meta.modifiedTime
        && existing.status === 'active'
        && (existing.chunks?.length || 0) > 0
        && (!isQa || existing.syncMode === 'qa_sheet')
      ) {
        skipped.push({ id, reason: 'unchanged' });
        return;
      }
    }

    const exported = await ctx.workspace.exportDriveFileText(mailbox, meta);
    if (!exported) {
      skipped.push({ id, reason: 'unsupported' });
      return;
    }

    await upsertCompanySource(ctx, {
      id,
      kind: exported.kind,
      title: meta.name,
      category: resolvedCategory,
      driveId: meta.id,
      parentFolderId,
      webViewLink: meta.webViewLink || '',
      mimeType: meta.mimeType,
      syncMode: isQa ? 'qa_sheet' : 'doc',
      freshnessDays,
      content: exported.text,
      driveModifiedTime: meta.modifiedTime || '',
      syncedBy: actor,
      isSimulation,
    });
    syncedSources.push(id);

    if (isQa) {
      const qaItems = parseQaRows(parseCsvRows(exported.text), {
        defaultCategory: resolvedCategory === 'general' ? 'security' : resolvedCategory,
        sourceDocId: meta.id,
        sourceTitle: meta.name,
        sourceRef: `drive:${meta.id}`,
      });
      for (let i = 0; i < qaItems.length; i += 1) {
        await upsertCompanyPrecedent(ctx, {
          id: `prec_sheet_${meta.id}_${i + 1}`,
          ...qaItems[i],
          sourceOrigin: 'qa_sheet',
          approvedBy: qaItems[i].approvedBy || actor,
          isSimulation,
        });
        importedPrecedents += 1;
      }
    }
  };

  if (rootMeta.mimeType !== FOLDER_MIME) {
    await processFile(rootMeta, '', category);
    return { targetId: rootMeta.id, kind: 'file', syncedSources, skipped, importedPrecedents, errors };
  }

  const rootCategory = category ? normalizeCategory(category) : normalizeCategory(rootMeta.name);
  await upsertCompanySource(ctx, {
    id: sourceIdFromDriveId(rootMeta.id),
    kind: 'drive_folder',
    title: rootMeta.name,
    category: rootCategory,
    driveId: rootMeta.id,
    webViewLink: rootMeta.webViewLink || '',
    mimeType: FOLDER_MIME,
    syncMode: importQa ? 'qa_sheet' : 'folder',
    freshnessDays,
    summary: `Registered Drive reference folder (${rootMeta.name})`,
    driveModifiedTime: rootMeta.modifiedTime || '',
    syncedBy: actor,
    isSimulation,
  });

  const children = await ctx.workspace.listDriveFolder(mailbox, rootMeta.id);
  for (const child of children) {
    try {
      if (child.mimeType === FOLDER_MIME) {
        const subCat = normalizeCategory(child.name, rootCategory);
        const subFiles = await ctx.workspace.listDriveFolder(mailbox, child.id);
        for (const sf of subFiles) {
          if (sf.mimeType !== FOLDER_MIME) await processFile(sf, child.id, subCat);
        }
      } else {
        await processFile(child, rootMeta.id, category ? rootCategory : normalizeCategory(child.name, rootCategory));
      }
    } catch (err) {
      errors.push({ id: child.id, name: child.name, error: err.message });
    }
  }

  return { targetId: rootMeta.id, kind: 'folder', syncedSources, skipped, importedPrecedents, errors };
}

export async function syncAllRegisteredDriveSources(ctx, { mailbox, actor = 'cron', force = false } = {}) {
  const sources = await listCompanySources(ctx);
  const targets = sources.filter((s) => s.driveId && (s.kind === 'drive_folder' || !s.parentFolderId));
  const syncedSources = [];
  const errors = [];
  let importedPrecedents = 0;
  for (const src of targets) {
    try {
      const res = await syncWorkspaceDriveTarget(ctx, {
        mailbox,
        target: src.driveId,
        category: src.category,
        freshnessDays: src.freshnessDays,
        importQa: src.syncMode === 'qa_sheet',
        force,
        isSimulation: Boolean(src.isSimulation),
        actor,
      });
      syncedSources.push(...res.syncedSources);
      errors.push(...res.errors);
      importedPrecedents += res.importedPrecedents;
    } catch (err) {
      errors.push({ id: src.id, driveId: src.driveId, error: err.message });
    }
  }
  return { targetsChecked: targets.length, syncedSources: [...new Set(syncedSources)], importedPrecedents, errors };
}

export async function cleanupSimulationKnowledge(ctx) {
  const { db } = await resolveKnowledgeDb(ctx);
  const deleted = { company_sources: 0, company_precedents: 0 };
  for (const col of ['company_sources', 'company_precedents']) {
    const docs = await db.listCollection(col, { pageSize: 500 }).catch(() => []);
    for (const d of docs) {
      if (d?.isSimulation === true || /^\[SIM\]/i.test(d?.title || '') || /^\[SIM\]/i.test(d?.question || '')) {
        await db.remove(`${col}/${d.id}`).catch(() => {});
        deleted[col] += 1;
      }
    }
  }
  return deleted;
}

const METADATA_IDENTITY_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity';

async function getOidcIdentityToken(audience, { fetch = globalThis.fetch } = {}) {
  const res = await fetch(`${METADATA_IDENTITY_URL}?audience=${encodeURIComponent(audience)}&format=full`, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`Metadata OIDC identity token failed (${res.status})`);
  return String(await res.text()).trim();
}

export async function resolveKnowledgeDeskAddon(ctx) {
  const { db, projectId } = await resolveKnowledgeDb(ctx);
  const [hubAddons, localAddons] = await Promise.all([
    db?.read ? db.read('config/addons').catch(() => null) : null,
    ctx.defaultDb && ctx.defaultDb !== db && ctx.defaultDb.read ? ctx.defaultDb.read('config/addons').catch(() => null) : null,
  ]);
  const kd = (hubAddons?.knowledge_desk?.installed === true ? hubAddons.knowledge_desk : null)
    || (localAddons?.knowledge_desk?.installed === true ? localAddons.knowledge_desk : null);
  if (!kd) return null;
  const workerUrl = String(kd.worker_url || kd.api_url || kd.url || '').trim().replace(/\/+$/, '');
  const url = String(kd.url || kd.default_url || workerUrl || '').trim().replace(/\/+$/, '');
  if (!workerUrl && !url) return null;
  return {
    installed: true,
    url,
    workerUrl: workerUrl || url,
    hubProject: kd.hub_project || projectId || '',
  };
}

export async function submitPrecedentCandidate(ctx, input = {}) {
  const addon = await resolveKnowledgeDeskAddon(ctx).catch(() => null);
  if (addon?.installed && addon?.workerUrl) {
    const fetchFn = ctx.fetch || globalThis.fetch;
    const token = ctx.getWorkerIdToken
      ? await ctx.getWorkerIdToken(addon.workerUrl)
      : await getOidcIdentityToken(addon.workerUrl, { fetch: fetchFn });
    const res = await fetchFn(`${addon.workerUrl}/api/v1/submissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'precedent_candidate',
        originApp: ctx.addonKey || 'legal_desk',
        sourceMatterRef: String(input.sourceRef || ''),
        submittedBy: String(input.approvedBy || 'counsel'),
        isSimulation: Boolean(input.isSimulation),
        rawPayload: {
          title: String(input.question || ''),
          category: normalizeCategory(input.category || 'legal'),
          topic: String(input.topic || ''),
          question: String(input.question || ''),
          approvedAnswer: String(input.approvedAnswer || input.answer || ''),
          fallbackPosition: String(input.fallbackPosition || ''),
          sourceDocIds: Array.isArray(input.sourceDocIds) ? input.sourceDocIds.filter(Boolean) : [],
          redactTerms: Array.isArray(input.redactTerms) ? input.redactTerms.filter(Boolean) : [],
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      throw new Error(`Knowledge Desk submission failed (${res.status}): ${json?.error || text}`);
    }
    return { mode: 'submitted_to_hub', submission: json?.submission || json };
  }

  const precedent = await upsertCompanyPrecedent(ctx, input);
  return { mode: 'direct_canon', precedent };
}

export async function submitPulseSignal(ctx, input = {}) {
  const addon = await resolveKnowledgeDeskAddon(ctx).catch(() => null);
  const category = normalizeCategory(input.category || 'legal');
  const layer = String(input.knowledgeLayer || 'pulse').toLowerCase() === 'core' ? 'core' : 'pulse';
  if (addon?.installed && addon?.workerUrl) {
    const fetchFn = ctx.fetch || globalThis.fetch;
    const token = ctx.getWorkerIdToken
      ? await ctx.getWorkerIdToken(addon.workerUrl)
      : await getOidcIdentityToken(addon.workerUrl, { fetch: fetchFn });
    const res = await fetchFn(`${addon.workerUrl}/api/v1/feeders/ingest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: String(input.title || '').trim(),
        content: String(input.content || '').trim(),
        category,
        knowledgeLayer: layer,
        originApp: 'legal_desk',
        originAgent: 'Legal Advisor',
        submittedBy: String(input.submittedBy || 'legal-desk'),
        sourceRef: String(input.sourceRef || ''),
        isSimulation: Boolean(input.isSimulation),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) throw new Error(`Knowledge Desk pulse ingest failed (${res.status}): ${json?.error || text}`);
    return { mode: 'submitted_to_hub', submission: json?.submission || json };
  }

  const source = await upsertCompanySource(ctx, {
    kind: 'manual_doc',
    knowledgeLayer: layer,
    title: String(input.title || 'Legal Desk Update').trim(),
    category,
    content: String(input.content || '').trim(),
    syncedBy: String(input.submittedBy || 'legal-desk'),
    isSimulation: Boolean(input.isSimulation),
  });
  return { mode: 'direct_canon', source };
}
