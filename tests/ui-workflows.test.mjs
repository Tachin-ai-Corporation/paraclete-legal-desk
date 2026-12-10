import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEditDeltaChars,
  createMatter,
  decideMatterQuestion,
  deriveMatterTags,
  listMatters,
  saveMatterDraft,
  attachMatterRedline,
  updateMatter,
} from '../lib/legal/matters.mjs';

function makeMemDb() {
  const store = new Map();
  return {
    async read(path) {
      const v = store.get(path);
      return v ? structuredClone(v) : null;
    },
    async write(path, data) {
      store.set(path, { ...structuredClone(data), id: path.split('/').pop(), _updateTime: new Date().toISOString() });
      return store.get(path);
    },
    async createOnly(path, data) {
      if (store.has(path)) {
        const err = new Error('exists');
        err.status = 409;
        throw err;
      }
      return this.write(path, data);
    },
    async updateIfUnmodified(path, data) {
      return this.write(path, data);
    },
    async remove(path) {
      store.delete(path);
    },
    async listCollection(col) {
      const prefix = `${col}/`;
      return [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v));
    },
    async query({ collectionId, filters = [] } = {}) {
      let rows = await this.listCollection(collectionId);
      for (const f of filters) {
        if (f.op === 'EQUAL') rows = rows.filter((r) => r?.[f.field] === f.value);
      }
      return rows;
    },
  };
}

function makeCtx(t = 1_765_360_000_000) {
  let nowVal = t;
  const db = makeMemDb();
  const defaultDb = makeMemDb();
  return {
    db,
    defaultDb,
    workspace: {
      sendReply: async (_from, payload) => ({ id: 'sent_1', from: _from, subject: payload.subject, deliveryTransport: 'ledger' }),
    },
    now: () => (nowVal += 1000),
    config: { projectId: 'paraclete-canary' },
  };
}

const ADMIN = { email: 'counsel@example.com', role: 'counsel', type: 'human' };
const AGENT = { email: 'legal-advisor@example.com', role: 'agent', type: 'agent' };

test('computeEditDeltaChars isolates small edits on long AI drafts to protect HER', () => {
  const draft = 'Dear Partner,\nWe reviewed your Mutual NDA and confirm standard confidentiality applies cleanly.\nRegards,\nLegal';
  assert.equal(computeEditDeltaChars(draft, draft), 0);
  const tweaked = draft.replace('Mutual NDA', 'Mutual NDA v2');
  assert.equal(computeEditDeltaChars(draft, tweaked), 3);
});

test('deriveMatterTags, tagCounts, and ?tag= filtering replace multi-queue sprawl', async () => {
  const ctx = makeCtx();
  const m1 = (await createMatter(ctx, { title: 'Mutual NDA', matterType: 'nda', riskLevel: 'low', body: 'Standard NDA', wakeAgent: false }, AGENT)).matter;
  const m2 = (await createMatter(ctx, { title: 'Enterprise MSA', matterType: 'msa', riskLevel: 'critical', body: 'Urgent MSA', wakeAgent: false }, AGENT)).matter;

  await updateMatter(ctx, m2.id, { status: 'needs_counsel', assigneeEmail: 'me', tags: ['soc2', 'Q1 Renewal!'] }, ADMIN);
  await updateMatter(ctx, m1.id, { status: 'closed', resolution: 'no_action_needed' }, ADMIN);

  const res = await listMatters(ctx, { viewerEmail: ADMIN.email, sort: 'risk_aging' });
  assert.equal(res.counts.all, 2);
  assert.equal(res.counts.closed, 1);
  assert.equal(res.workQueues.mine, 1);
  assert.equal(res.tagCounts.nda, 1);
  assert.equal(res.tagCounts.msa, 1);
  assert.equal(res.tagCounts.soc2, 1);
  assert.equal(res.tagCounts['q1-renewal'], 1);
  assert.equal(res.tagCounts['draft-ready'], 1);
  assert.equal(res.tagCounts['high-risk'], 1);

  const soc2Only = await listMatters(ctx, { viewerEmail: ADMIN.email, tag: 'soc2' });
  assert.equal(soc2Only.matters.length, 1);
  assert.equal(soc2Only.matters[0].id, m2.id);
  assert.equal(soc2Only.tagCounts.nda, 1);
  assert.deepEqual(deriveMatterTags({ matterType: 'litigation_hold', status: 'new' }), ['litigation-hold']);
});

test('decideMatterQuestion supports batch redline acceptance, editedBody delta HER, and reopen', async () => {
  const ctx = makeCtx();
  const created = await createMatter(ctx, { title: 'Enterprise MSA', matterType: 'msa', body: 'Review MSA terms', wakeAgent: false }, AGENT);
  const mId = created.matter.id;

  await attachMatterRedline(ctx, mId, {
    quotesVerified: true,
    flags: [
      { clause: 'Liability Cap', currentText: '1 month fees', proposedText: '12 months fees', severity: 'high' },
      { clause: 'Governing Law', currentText: 'New York', proposedText: 'Delaware', severity: 'medium' },
    ],
  }, AGENT);

  const batchRes = await decideMatterQuestion(ctx, mId, { decision: 'redline_decision_all', status: 'accepted' }, ADMIN);
  assert.equal(batchRes.matter.redlines.every((r) => r.status === 'accepted'), true);

  const baseBody = 'Hello Partner,\nWe propose a 12-month liability cap and Delaware governing law per Company standard.\nBest,\nLegal Team';
  await saveMatterDraft(ctx, mId, { body: baseBody, to: 'partner@example.org' }, AGENT);

  const editedBody = baseBody.replace('Legal Team', 'Counsel');
  const sendRes = await decideMatterQuestion(ctx, mId, {
    decision: 'approve_draft',
    editedBody,
    sendImmediately: true,
    close: true,
  }, ADMIN);
  assert.equal(sendRes.matter.status, 'closed');
  assert.equal(sendRes.matter.activeDraft.body, editedBody);
  assert.ok(sendRes.matter.metrics.her <= 0.25);

  const reopened = await decideMatterQuestion(ctx, mId, { decision: 'reopen' }, ADMIN);
  assert.equal(reopened.matter.status, 'needs_counsel');
});
