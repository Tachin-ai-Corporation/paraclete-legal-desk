import { recordAuditEvent, newTraceId } from '../desk-core/audit.mjs';

const VALID_ROLES = new Set(['admin', 'counsel', 'agent', 'viewer']);

export async function listUsers(ctx) {
  const docs = await ctx.db.listCollection('users', { pageSize: 200 });
  const users = docs
    .map((d) => ({ ...d, email: d.email || d.id }))
    .sort((a, b) => String(a.email).localeCompare(String(b.email)));
  return { users };
}

export async function upsertUser(ctx, payload, actor) {
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    return { error: 'Valid email is required', status: 400 };
  }
  const role = VALID_ROLES.has(payload.role) ? payload.role : 'counsel';
  const existing = await ctx.db.read(`users/${email}`);
  const nowIso = new Date(ctx.now()).toISOString();
  const user = {
    email,
    name: String(payload.name || existing?.name || email.split('@')[0]),
    role,
    title: String(payload.title || existing?.title || ''),
    status: payload.status === 'disabled' ? 'disabled' : 'active',
    active: payload.active !== undefined ? Boolean(payload.active) : payload.status !== 'disabled',
    updatedAt: nowIso,
    createdAt: existing?.createdAt || nowIso,
  };
  await ctx.db.write(`users/${email}`, user);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'user.upserted',
    summary: `Updated Legal Desk user ${email} (${role})`,
    actor,
  });
  return { user };
}

export async function removeUser(ctx, emailParam, actor) {
  const email = decodeURIComponent(String(emailParam || '')).trim().toLowerCase();
  if (!email) return { error: 'Email is required', status: 400 };
  await ctx.db.remove(`users/${email}`);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'user.removed',
    summary: `Removed Legal Desk user ${email}`,
    actor,
  });
  return { ok: true, email };
}
