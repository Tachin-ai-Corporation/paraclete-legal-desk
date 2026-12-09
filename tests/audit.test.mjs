import test from 'node:test';
import assert from 'node:assert/strict';
import { recordAuditEvent, verifyAuditChain, queryAuditEvents } from '../lib/desk-core/audit.mjs';

function makeMemDb() {
  const store = new Map();
  let tick = 1;
  return {
    store,
    async read(p) {
      const val = store.get(p);
      return val ? structuredClone(val) : null;
    },
    async write(p, data) {
      const rec = { ...structuredClone(data), id: p.split('/').pop(), _updateTime: `t${tick++}` };
      store.set(p, rec);
      return structuredClone(rec);
    },
    async createOnly(p, data) {
      if (store.has(p)) {
        const err = new Error('Already exists');
        err.status = 409;
        throw err;
      }
      return this.write(p, data);
    },
    async updateIfUnmodified(p, data) {
      return this.write(p, data);
    },
    async listCollection(col) {
      const prefix = `${col}/`;
      return [...store.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([, v]) => structuredClone(v));
    },
  };
}

test('audit ledger builds valid SHA-256 hash chain and detects tampering', async () => {
  const db = makeMemDb();
  let t = Date.parse('2026-12-09T10:00:00Z');
  const ctx = { db, now: () => (t += 1000) };

  await recordAuditEvent(ctx, {
    action: 'matter.created',
    summary: 'Created MAT-1001',
    matterId: 'm1',
    matterNumber: 'MAT-1001',
  });
  await recordAuditEvent(ctx, {
    action: 'matter.triaged',
    summary: 'Triaged MAT-1001',
    matterId: 'm1',
    matterNumber: 'MAT-1001',
  });

  const ok = await verifyAuditChain(ctx);
  assert.equal(ok.verified, true);
  assert.equal(ok.verifiedCount, 2);

  const q = await queryAuditEvents(ctx, { matterId: 'MAT-1001' });
  assert.equal(q.total, 2);

  // Tamper with the first event summary and verify chain catches it
  const firstKey = [...db.store.keys()].find((k) => k.startsWith('audit_events/'));
  const tampered = db.store.get(firstKey);
  tampered.summary = 'FORGED SUMMARY';
  db.store.set(firstKey, tampered);

  const bad = await verifyAuditChain(ctx);
  assert.equal(bad.verified, false);
  assert.ok(bad.failures.length >= 1);
});
