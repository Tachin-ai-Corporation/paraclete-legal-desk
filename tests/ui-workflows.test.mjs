import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEditDeltaChars,
  createMatter,
  decideMatterQuestion,
  deriveMatterTags,
  listMatters,
  recordMatterTriage,
  saveMatterDraft,
  attachMatterRedline,
  updateMatter,
} from '../lib/legal/matters.mjs';
import { formatMatterPreview, visiblePolicyLabels } from '../lib/ui-labels.js';
import { listObligations, upsertObligation } from '../lib/legal/obligations.mjs';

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
    async patchFields(path, fields) {
      const cur = store.get(path) || {};
      return this.write(path, { ...cur, ...structuredClone(fields) });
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

test('formatMatterPreview strips review-aid boilerplate and markdown while preserving currency figures', () => {
  const raw = '*A review aid, not legal advice. Items marked "for counsel" need a lawyer\'s decision.*\n\n### Bottom Line\nSecond installment of **$225,000** is due 30 days after execution per [Bridge Amendment](https://docs.google.com/document/d/doc1).';
  const preview = formatMatterPreview(raw, 200);
  assert.equal(preview.includes('A review aid'), false);
  assert.equal(preview.includes('###'), false);
  assert.equal(preview.includes('https://'), false);
  assert.ok(preview.startsWith('Bottom Line Second installment of $225,000'));
  assert.ok(preview.includes('Bridge Amendment'));

  assert.deepEqual(
    visiblePolicyLabels(['pol_commercial_redline', 'pol_no_autonomous_commitment', 'pol_ai_hitl']),
    ['Commercial Redline Gate', 'Counsel Approval Gate'],
  );
});

test('createMatter and recordMatterTriage preserve distinct short summary, Markdown Counsel Brief, tags, and driveDocIds', async () => {
  const ctx = makeCtx();
  const created = await createMatter(ctx, {
    title: 'Wellstar Bridge Amendment Installment Review',
    matterType: 'msa',
    priority: 'high',
    summary: 'Unsigned bridge amendment sets a $225,000 second installment due 30 days after signing.',
    body: 'Proactive Drive audit finding.',
    tags: ['MSA', 'Renewal'],
    driveDocIds: ['doc_wellstar_1'],
    intakeChannel: 'proactive',
    wakeAgent: false,
  }, AGENT);

  assert.deepEqual(created.matter.tags, ['msa', 'renewal']);
  assert.deepEqual(created.matter.driveDocIds, ['doc_wellstar_1']);
  const interactions = await ctx.db.listCollection('interactions');
  assert.equal(interactions[0].kind, 'internal_note');
  assert.equal(interactions[0].channel, 'proactive');

  const triaged = await recordMatterTriage(ctx, created.matter.id, {
    matterType: 'msa',
    priority: 'high',
    riskLevel: 'medium',
    summary: 'Unsigned bridge amendment sets a $225,000 second installment due 30 days after signing.',
    executiveSummary: '### Bottom Line\nInstallment is **$225,000**.\n\n*Review aid, not legal advice.*',
    tags: ['redlines'],
    playbookStatus: 'escalate_counsel',
  }, AGENT);

  assert.equal(triaged.matter.summary, 'Unsigned bridge amendment sets a $225,000 second installment due 30 days after signing.');
  assert.equal(triaged.matter.prepBundle.executiveSummary, '### Bottom Line\nInstallment is **$225,000**.\n\n*Review aid, not legal advice.*');
  assert.deepEqual(triaged.matter.tags, ['msa', 'renewal', 'redlines']);
});

test('closing a matter as no_action_needed or duplicate auto-waives active obligations while preserving active litigation holds', async () => {
  const ctx = makeCtx();
  const soonIso = new Date(ctx.now() + 10 * 86_400_000).toISOString().slice(0, 10);

  const dismissed = await createMatter(ctx, { title: 'Dismissed Matter', matterType: 'msa', wakeAgent: false }, AGENT);
  const completed = await createMatter(ctx, { title: 'Completed Matter', matterType: 'msa', wakeAgent: false }, AGENT);
  const dup = await createMatter(ctx, { title: 'Duplicate Matter', matterType: 'msa', wakeAgent: false }, AGENT);
  const open = await createMatter(ctx, { title: 'Open Matter', matterType: 'msa', wakeAgent: false }, AGENT);

  const oDismissedActive = (await upsertObligation(ctx, { matterId: dismissed.matter.id, title: 'Payment SLA', kind: 'obligation', dueDate: soonIso }, AGENT)).obligation;
  const oDismissedHold = (await upsertObligation(ctx, { matterId: dismissed.matter.id, title: 'Litigation Hold', kind: 'litigation_hold', dueDate: soonIso }, AGENT)).obligation;
  const oCompleted = (await upsertObligation(ctx, { matterId: completed.matter.id, title: 'Completed Survival Obligation', kind: 'obligation', dueDate: soonIso }, AGENT)).obligation;
  const oDupUpcoming = (await upsertObligation(ctx, { matterId: dup.matter.id, title: 'Dup Renewal Notice', kind: 'renewal', status: 'upcoming', dueDate: soonIso }, AGENT)).obligation;
  const oOpen = (await upsertObligation(ctx, { matterId: open.matter.id, title: 'Open Notice', kind: 'renewal', dueDate: soonIso }, AGENT)).obligation;

  // Before close, listObligations enriches with parent matter metadata.
  const pre = await listObligations(ctx, { days: 90 });
  assert.equal(pre.obligations.length, 5);
  assert.equal(pre.obligations.find((o) => o.id === oDismissedActive.id).matterNumber, dismissed.matter.matterNumber);

  // Closing as completed preserves contractual obligations.
  const compRes = await updateMatter(ctx, completed.matter.id, { status: 'closed', resolution: 'completed' }, ADMIN);
  assert.equal(compRes.waivedObligationIds, undefined);
  assert.equal((await ctx.db.read(`obligations/${oCompleted.id}`)).status, 'active');

  // Closing as no_action_needed waives active/upcoming non-hold obligations and keeps active litigation holds.
  const disRes = await updateMatter(ctx, dismissed.matter.id, { status: 'closed', resolution: 'no_action_needed' }, ADMIN);
  assert.deepEqual(disRes.waivedObligationIds, [oDismissedActive.id]);
  const updatedDismissedObl = await ctx.db.read(`obligations/${oDismissedActive.id}`);
  assert.equal(updatedDismissedObl.status, 'waived');
  assert.ok(updatedDismissedObl.notes.includes('Auto-waived'));
  assert.equal((await ctx.db.read(`obligations/${oDismissedHold.id}`)).status, 'hold_active');

  // Closing via decideMatterQuestion as duplicate waives upcoming obligations too.
  const dupRes = await decideMatterQuestion(ctx, dup.matter.id, { decision: 'close', resolution: 'duplicate' }, ADMIN);
  assert.deepEqual(dupRes.waivedObligationIds, [oDupUpcoming.id]);
  assert.equal((await ctx.db.read(`obligations/${oDupUpcoming.id}`)).status, 'waived');

  // Simulate an older dismissed-matter obligation that is still marked active:
  // days: 90 and excludeClosedMatters: true must hide it while preserving active holds & open matters.
  await ctx.db.patchFields(`obligations/${oDismissedActive.id}`, { status: 'active' });
  const daysFiltered = await listObligations(ctx, { days: 90 });
  const ids90 = daysFiltered.obligations.map((o) => o.id);
  assert.equal(ids90.includes(oDismissedActive.id), false);
  assert.equal(ids90.includes(oDismissedHold.id), true);
  assert.equal(ids90.includes(oCompleted.id), true);
  assert.equal(ids90.includes(oOpen.id), true);

  const incl = await listObligations(ctx, { days: 90, includeClosedMatters: true });
  assert.equal(incl.obligations.some((o) => o.id === oDismissedActive.id), true);

  const exclAll = await listObligations(ctx, { excludeClosedMatters: true });
  assert.equal(exclAll.obligations.some((o) => o.id === oDismissedActive.id), false);
  assert.equal(exclAll.obligations.some((o) => o.id === oDismissedHold.id), true);
});
