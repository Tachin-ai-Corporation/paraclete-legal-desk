import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearKnowledgeHubCache,
  resolveKnowledgeDb,
  syncWorkspaceDriveTarget,
  searchCompanyKnowledge,
} from '../lib/desk-core/company-knowledge.mjs';
import { createMatter, saveMatterDraft, decideMatterQuestion, cleanupSimulationData } from '../lib/legal/matters.mjs';

function makeStore() {
  const store = new Map();
  let tick = 1;
  return {
    store,
    db: {
      projectId: 'paraclete-canary',
      async read(p) { return store.get(p) ? structuredClone(store.get(p)) : null; },
      async write(p, d) { const r = { ...structuredClone(d), id: p.split('/').pop(), _updateTime: `t${tick++}` }; store.set(p, r); return structuredClone(r); },
      async createOnly(p, d) { return this.write(p, d); },
      async updateIfUnmodified(p, d) { return this.write(p, d); },
      async patchFields(p, patch) { const c = store.get(p) || {}; return this.write(p, { ...c, ...patch }); },
      async listCollection(col) {
        const prefix = `${col}/`;
        return [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v));
      },
      async query({ collectionId, filters = [] }) {
        const rows = await this.listCollection(collectionId);
        return rows.filter((r) => filters.every((f) => r[f.field] === f.value));
      },
      async remove(p) { store.delete(p); },
    },
  };
}

function makeCtx() {
  const desk = makeStore();
  const def = makeStore();
  const files = {
    folder_kb: { id: 'folder_kb', name: 'Company Context', mimeType: 'application/vnd.google-apps.folder', modifiedTime: '2026-12-10T00:00:00Z' },
    doc_prod: { id: 'doc_prod', name: 'Product Spec', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-12-10T00:00:00Z' },
    sheet_qa: { id: 'sheet_qa', name: 'Security Q&A', mimeType: 'application/vnd.google-apps.spreadsheet', modifiedTime: '2026-12-10T00:00:00Z' },
  };
  let clock = Date.parse('2026-12-10T10:00:00Z');
  return {
    config: { projectId: 'paraclete-canary', dbName: 'legal-desk' },
    db: desk.db,
    defaultDb: def.db,
    knowledgeDb: def.db,
    workspace: {
      async getDriveFileMeta(_m, id) { return files[id]; },
      async listDriveFolder(_m, id) { return id === 'folder_kb' ? [files.doc_prod, files.sheet_qa] : []; },
      async exportDriveFileText(_m, f) {
        if (f.id === 'doc_prod') return { kind: 'drive_doc', text: '# Retention\nBackups are retained for 30 days and zero customer data is used for model training.' };
        if (f.id === 'sheet_qa') return { kind: 'drive_sheet', text: 'Question,Answer,Category\n"Breach notification window?","48 hours from confirmation.",security' };
        return null;
      },
      async sendReply(_m, args) { return { id: 'msg_1', deliveryTransport: 'simulated_outbox', to: args.to, subject: args.subject }; },
    },
    now: () => (clock += 1000),
  };
}

test('Drive sync populates shared knowledge, intake matches sources, counsel approval promotes sanitized precedent, and cleanup removes sim records', async () => {
  const ctx = makeCtx();
  const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };
  const counsel = { type: 'human', email: 'counsel@example.com', role: 'counsel' };
  const agent = { type: 'agent', email: 'legal@example.com', role: 'agent' };

  const syncRes = await syncWorkspaceDriveTarget(ctx, {
    mailbox: 'legal@example.com',
    target: 'folder_kb',
    importQa: true,
    isSimulation: true,
    actor: admin.email,
  });
  assert.equal(syncRes.syncedSources.length, 2);
  assert.equal(syncRes.importedPrecedents, 1);

  const created = await createMatter(ctx, {
    title: 'Prospect DPA Security Questionnaire',
    matterType: 'dpa',
    counterparty: 'Northwind Prospect',
    requesterEmail: 'security@northwind.example.com',
    body: 'Please confirm your breach notification window and whether customer data trains models.',
    isSimulation: true,
    wakeAgent: true,
  }, { type: 'system', email: 'intake@example.com', role: 'system' });

  assert.ok(created.matter.matchedKnowledge.length >= 2);
  const matterId = created.matter.id;

  await saveMatterDraft(ctx, matterId, {
    subject: 'Re: Security Questionnaire',
    body: 'For Northwind Prospect: backups purge in 30 days and Counsel approved a 36-hour breach notice compromise (contact privacy@northwind.example.com).',
  }, agent);

  const dec = await decideMatterQuestion(ctx, matterId, {
    decision: 'approve_draft',
    sendImmediately: true,
    saveAsPrecedent: true,
    precedent: { topic: 'Breach SLA Fallback', fallbackPosition: '36 hours for enterprise tier' },
  }, counsel);

  assert.ok(dec.promotedPrecedent);
  assert.doesNotMatch(dec.promotedPrecedent.approvedAnswer, /Northwind Prospect|northwind\.example\.com/);
  assert.match(dec.promotedPrecedent.approvedAnswer, /36-hour breach notice/);

  const reused = await searchCompanyKnowledge(ctx, { query: '36-hour breach notification', limit: 3 });
  assert.ok(reused.some((h) => h.hitType === 'precedent' && /36-hour/.test(h.snippet)));

  const cleanup = await cleanupSimulationData(ctx, admin);
  assert.equal(cleanup.deleted.company_sources, 3);
  assert.equal(cleanup.deleted.company_precedents, 2);
});

test('decideMatterQuestion submits precedent candidate to Knowledge Desk Hub via OIDC when installed', async () => {
  const ctx = makeCtx();
  const counsel = { type: 'human', email: 'counsel@example.com', role: 'counsel' };
  const agent = { type: 'agent', email: 'legal@example.com', role: 'agent' };

  await ctx.defaultDb.write('config/addons', {
    knowledge_desk: {
      installed: true,
      url: 'https://knowledge-desk.example.com',
      worker_url: 'https://knowledge-desk-worker.example.com',
    },
  });

  const posted = [];
  ctx.getWorkerIdToken = async () => 'oidc-test-token';
  ctx.fetch = async (url, init = {}) => {
    posted.push({ url: String(url), init, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ submission: { id: 'sub_99', submissionNumber: 'KB-SUB-1099', status: 'pending_agent' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const created = await createMatter(ctx, {
    title: 'Breach Notification Window',
    matterType: 'dpa',
    counterparty: 'Northwind Prospect',
    requesterEmail: 'security@northwind.example.com',
    body: 'What is our breach SLA?',
    isSimulation: true,
    wakeAgent: false,
  }, { type: 'system', email: 'intake@example.com', role: 'system' });

  await saveMatterDraft(ctx, created.matter.id, {
    subject: 'Re: Breach SLA',
    body: 'Confirmed security incidents are reported within 24 hours.',
  }, agent);

  const dec = await decideMatterQuestion(ctx, created.matter.id, {
    decision: 'approve_draft',
    saveAsPrecedent: true,
  }, counsel);

  assert.equal(dec.submittedPrecedentCandidate?.id, 'sub_99');
  assert.equal(dec.promotedPrecedent, undefined);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, 'https://knowledge-desk-worker.example.com/api/v1/submissions');
  assert.equal(posted[0].init.headers.Authorization, 'Bearer oidc-test-token');
  assert.equal(posted[0].body.kind, 'precedent_candidate');
  assert.equal(posted[0].body.originApp, 'legal_desk');
  assert.deepEqual(posted[0].body.rawPayload.redactTerms, ['Northwind Prospect']);
});

test('resolveKnowledgeDb resolves config/addons hub_project and CRM knowledge-curator discovery', async () => {
  clearKnowledgeHubCache();
  try {
    const store = new Map([
      ['local:config/settings', {}],
      ['local:config/addons', { knowledge_desk: { installed: true, hub_project: 'hub-addons-01' } }],
      ['hub-crm-02:config/addons', { knowledge_desk: { installed: true, worker_url: 'https://kb-crm.example.com' } }],
    ]);
    const makeProjectDb = (pid) => ({
      projectId: pid,
      forProject(nextPid) { return makeProjectDb(nextPid); },
      async read(p) { return store.get(`${pid}:${p}`) || null; },
    });

    // 1) Explicit hub_project from config/addons
    const fromAddons = await resolveKnowledgeDb({
      config: { projectId: 'local' },
      defaultDb: makeProjectDb('local'),
    });
    assert.equal(fromAddons.projectId, 'hub-addons-01');
    assert.equal(fromAddons.db.projectId, 'hub-addons-01');

    // 2) Zero-config CRM fallback when neither settings nor config/addons names a Hub
    store.set('local:config/addons', {});
    const fromCrm = await resolveKnowledgeDb({
      config: { projectId: 'local' },
      defaultDb: makeProjectDb('local'),
      getAccessToken: async () => 'oauth-tok',
      fetch: async (url) => {
        assert.match(String(url), /cloudresourcemanager\.googleapis\.com\/v3\/projects:search/);
        return {
          ok: true,
          async json() { return { projects: [{ projectId: 'hub-crm-02', lifecycleState: 'ACTIVE' }] }; },
        };
      },
    });
    assert.equal(fromCrm.projectId, 'hub-crm-02');
    assert.equal(fromCrm.db.projectId, 'hub-crm-02');
  } finally {
    clearKnowledgeHubCache();
  }
});
