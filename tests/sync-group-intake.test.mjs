import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveEffectiveSender,
  parseGmailMessage,
  createWorkspaceClient,
} from '../lib/desk-core/dwd-workspace.mjs';
import {
  createMatter,
  recordMatterTriage,
  saveMatterDraft,
  decideMatterQuestion,
  resolveIntakeAddress,
  resolveWatchedMailbox,
} from '../lib/legal/matters.mjs';
import {
  renewGmailWatch,
  syncUnifiedIntake,
  getIntakeStatus,
} from '../lib/legal/sync.mjs';

function makeStoreDb(initial = []) {
  const store = new Map(initial.map(([k, v]) => [k, structuredClone(v)]));
  let tick = 1;
  return {
    store,
    async read(p) {
      const v = store.get(p);
      return v ? structuredClone(v) : null;
    },
    async write(p, d) {
      const rec = { ...structuredClone(d), id: p.split('/').pop(), _updateTime: `t${tick++}` };
      store.set(p, rec);
      return structuredClone(rec);
    },
    async createOnly(p, d) {
      if (store.has(p)) {
        const err = new Error('Conflict');
        err.status = 409;
        throw err;
      }
      return this.write(p, d);
    },
    async updateIfUnmodified(p, d) {
      return this.write(p, d);
    },
    async patchFields(p, patch) {
      const cur = store.get(p) || {};
      return this.write(p, { ...cur, ...patch });
    },
    async listCollection(col) {
      const prefix = `${col}/`;
      return [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v));
    },
    async query({ collectionId, filters = [] }) {
      const rows = await this.listCollection(collectionId);
      return rows.filter((r) => filters.every((f) => r[f.field] === f.value));
    },
    async remove(p) {
      store.delete(p);
    },
  };
}

test('Google Group @legal intake resolves distinct intakeAddress and DWD watchedMailbox', async () => {
  const db = makeStoreDb([
    ['org_settings/default', { intakeAddress: 'legal@example.com' }],
  ]);
  const defaultDb = makeStoreDb([
    ['config/workspace_account', { account: 'legal-agent@example.com' }],
  ]);
  const ctx = {
    config: { projectId: 'your-gcp-project', dbName: 'legal-desk', pubsubTopic: 'projects/your-gcp-project/topics/legal-desk-gmail-push' },
    db,
    defaultDb,
    now: () => Date.parse('2026-12-10T12:00:00Z'),
  };

  assert.equal(await resolveIntakeAddress(ctx), 'legal@example.com');
  assert.equal(await resolveWatchedMailbox(ctx), 'legal-agent@example.com');

  const watchedCalls = [];
  ctx.workspace = {
    async watchMailbox(mailbox, topic) {
      watchedCalls.push({ mailbox, topic });
      return { expiration: '1797000000000', historyId: '9001' };
    },
  };

  const watchRes = await renewGmailWatch(ctx);
  assert.equal(watchRes.ok, true);
  assert.equal(watchedCalls.length, 1);
  assert.equal(watchedCalls[0].mailbox, 'legal-agent@example.com');

  const status = await getIntakeStatus(ctx);
  assert.equal(status.intakeAddress, 'legal@example.com');
  assert.equal(status.watchedMailbox, 'legal-agent@example.com');
  assert.equal(status.watchStatus, 'active');
});

test('syncUnifiedIntake queries watchedMailbox, unwraps Google Group DMARC sender, and skips self-loops', async () => {
  const db = makeStoreDb([
    ['org_settings/default', { intakeAddress: 'legal@example.com', wakeAgentOnNewMatter: false }],
  ]);
  const defaultDb = makeStoreDb([
    ['config/workspace_account', { account: 'legal-agent@example.com' }],
  ]);

  const rawGroupMsg = parseGmailMessage({
    id: 'msg_ext_1',
    threadId: 'thr_ext_1',
    payload: {
      headers: [
        { name: 'From', value: 'External Counsel via Legal <legal@example.com>' },
        { name: 'To', value: 'legal@example.com' },
        { name: 'X-Original-Sender', value: 'gc@vendor.example.org' },
        { name: 'Subject', value: 'Acme Vendor NDA Review' },
      ],
      mimeType: 'text/plain',
      body: { data: Buffer.from('Please review the attached mutual NDA.').toString('base64url') },
    },
  });

  const rawSelfMsg = parseGmailMessage({
    id: 'msg_self_1',
    threadId: 'thr_self_1',
    payload: {
      headers: [
        { name: 'From', value: 'legal-agent@example.com' },
        { name: 'To', value: 'legal@example.com' },
        { name: 'Subject', value: 'Internal sync test' },
      ],
      mimeType: 'text/plain',
      body: { data: Buffer.from('Self-sent message').toString('base64url') },
    },
  });

  const resolved = resolveEffectiveSender(rawGroupMsg, {
    intakeAddress: 'legal@example.com',
    watchedMailbox: 'legal-agent@example.com',
  });
  assert.equal(resolved.email, 'gc@vendor.example.org');
  assert.equal(resolved.relayedBy, 'legal@example.com');

  const queriedMailboxes = [];
  const ctx = {
    config: { projectId: 'your-gcp-project', dbName: 'legal-desk' },
    db,
    defaultDb,
    workspace: {
      async listMessages(mailbox) {
        queriedMailboxes.push(mailbox);
        return { messages: [{ id: 'msg_ext_1' }, { id: 'msg_self_1' }] };
      },
      async getMessage(mailbox, id) {
        queriedMailboxes.push(`${mailbox}:${id}`);
        return id === 'msg_ext_1' ? rawGroupMsg : rawSelfMsg;
      },
    },
    now: () => Date.parse('2026-12-10T12:05:00Z'),
  };

  const summary = await syncUnifiedIntake(ctx, { trigger: 'manual' });
  assert.equal(summary.intakeAddress, 'legal@example.com');
  assert.equal(summary.watchedMailbox, 'legal-agent@example.com');
  assert.equal(summary.ingestedCount, 1);
  assert.deepEqual(queriedMailboxes, [
    'legal-agent@example.com',
    'legal-agent@example.com:msg_ext_1',
    'legal-agent@example.com:msg_self_1',
  ]);

  const matters = await db.listCollection('matters');
  assert.equal(matters.length, 1);
  assert.equal(matters[0].requesterEmail, 'gc@vendor.example.org');
});

test('sendMatterReply authenticates DWD against watchedMailbox while setting From to group intakeAddress', async () => {
  const db = makeStoreDb([
    ['org_settings/default', { intakeAddress: 'legal@example.com', wakeAgentOnNewMatter: false }],
  ]);
  const defaultDb = makeStoreDb([
    ['config/workspace_account', { account: 'legal-agent@example.com' }],
  ]);
  const sentCalls = [];
  const ctx = {
    config: { projectId: 'your-gcp-project', dbName: 'legal-desk' },
    db,
    defaultDb,
    workspace: {
      async sendReply(mailbox, payload) {
        sentCalls.push({ mailbox, ...payload });
        return {
          id: 'sent_1',
          threadId: payload.original?.threadId || 'thr_1',
          from: payload.from,
          to: payload.to,
          subject: payload.subject,
          deliveryTransport: 'gmail_send',
        };
      },
    },
    now: () => Date.parse('2026-12-10T12:10:00Z'),
  };

  const created = await createMatter(ctx, {
    title: 'Vendor NDA',
    matterType: 'nda',
    requesterEmail: 'counsel@vendor.example.org',
    body: 'Please review.',
    wakeAgent: false,
  }, { type: 'system', email: 'intake@example.com', role: 'system' });

  await recordMatterTriage(ctx, created.matter.id, {
    matterType: 'nda',
    summary: 'Standard mutual NDA.',
  }, { type: 'agent', email: 'legal-agent@example.com', role: 'agent' });

  await saveMatterDraft(ctx, created.matter.id, {
    body: 'Approved with minor edits.',
    to: 'counsel@vendor.example.org',
    subject: 'Re: Vendor NDA',
  }, { type: 'agent', email: 'legal-agent@example.com', role: 'agent' });

  const decided = await decideMatterQuestion(
    ctx,
    created.matter.id,
    { decision: 'approve_draft', sendImmediately: true },
    { type: 'human', email: 'gc@example.com', role: 'counsel' },
  );

  assert.equal(decided.matter.status, 'counterparty_waiting');
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].mailbox, 'legal-agent@example.com');
  assert.equal(sentCalls[0].from, 'legal@example.com');
});

test('createWorkspaceClient.sendReply falls back to mailbox sender if group Send-As alias is unverified', async () => {
  const fetchCalls = [];
  const mockFetch = async (url, opts) => {
    fetchCalls.push({ url: String(url), body: opts?.body ? String(opts.body) : '' });
    if (String(url).includes(':signJwt')) {
      return new Response(JSON.stringify({ signedJwt: 'signed.jwt' }), { status: 200 });
    }
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'dwd_tok', expires_in: 3600 }), { status: 200 });
    }
    if (String(url).includes('/messages/send')) {
      const parsed = JSON.parse(opts.body);
      const rawMime = Buffer.from(parsed.raw, 'base64url').toString('utf8');
      if (rawMime.includes('From: legal@example.com')) {
        return new Response(JSON.stringify({ error: { message: 'Send-as alias not verified' } }), { status: 400 });
      }
      return new Response(JSON.stringify({ id: 'gmail_ok_1', threadId: 'thr_1' }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const client = createWorkspaceClient({
    dwdSigner: 'paraclete-dwd@your-gcp-project.iam.gserviceaccount.com',
    getGcpToken: async () => 'gcp_tok',
    fetch: mockFetch,
  });

  const res = await client.sendReply('legal-agent@example.com', {
    original: { threadId: 'thr_1', subject: 'NDA' },
    from: 'legal@example.com',
    to: 'counsel@vendor.example.org',
    body: 'Attached are our edits.',
  });

  assert.equal(res.deliveryTransport, 'gmail_send');
  assert.equal(res.from, 'legal-agent@example.com');
  assert.equal(res.fallbackFromMailbox, true);
});
