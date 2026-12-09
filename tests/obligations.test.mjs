import test from 'node:test';
import assert from 'node:assert/strict';
import { upsertObligation, checkObligationConflicts, listObligations } from '../lib/legal/obligations.mjs';

function makeDb() {
  const store = new Map();
  return {
    async read(p) {
      return store.get(p) ? structuredClone(store.get(p)) : null;
    },
    async write(p, d) {
      store.set(p, structuredClone(d));
      return d;
    },
    async createOnly(p, d) {
      return this.write(p, d);
    },
    async listCollection(col) {
      return [...store.entries()].filter(([k]) => k.startsWith(`${col}/`)).map(([, v]) => structuredClone(v));
    },
  };
}

test('checkObligationConflicts detects active litigation hold before DSAR deletion', async () => {
  const ctx = { db: makeDb(), now: () => Date.parse('2026-12-09T09:00:00Z') };
  const agent = { type: 'agent', email: 'legal@example.com', role: 'agent' };

  await upsertObligation(ctx, {
    title: 'Preservation Hold: former employee Alex',
    kind: 'litigation_hold',
    party: 'Acme Litigation',
    custodians: ['alex.employee@example.com', 'acct_7781'],
    notes: 'Preserve all mailbox and Slack history for Alex.',
  }, agent);

  await upsertObligation(ctx, {
    title: 'CloudHost Renewal Notice',
    kind: 'renewal',
    party: 'CloudHost',
    dueDate: '2026-12-28',
    noticeDate: '2026-12-20',
  }, agent);

  const conflict = await checkObligationConflicts(ctx, { query: 'alex.employee@example.com' });
  assert.equal(conflict.hasConflict, true);
  assert.equal(conflict.conflicts.length, 1);

  const clear = await checkObligationConflicts(ctx, { query: 'unrelated.user@example.org' });
  assert.equal(clear.hasConflict, false);

  const upcoming = await listObligations(ctx, { days: 30 });
  assert.equal(upcoming.obligations.some((o) => o.party === 'CloudHost'), true);
});
