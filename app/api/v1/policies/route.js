import { runApiRoute } from '@/lib/legal/route.mjs';
import { DEFAULT_LEGAL_POLICIES } from '@/lib/legal/policies.mjs';
import { recordAuditEvent, newTraceId } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const saved = await ctx.db.listCollection('policies', { pageSize: 100 }).catch(() => []);
      const byId = new Map(DEFAULT_LEGAL_POLICIES.map((p) => [p.id, p]));
      for (const s of saved) byId.set(s.id, s);
      const kbDocs = await ctx.db.listCollection('kb_docs', { pageSize: 50 }).catch(() => []);
      return {
        policies: [...byId.values()],
        kbDocs: kbDocs.map((d) => ({ id: d.id, title: d.title, syncedAt: d.syncedAt, length: (d.content || '').length })),
      };
    },
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      if (!body?.id) return { error: 'Policy id is required', status: 400 };
      const nowIso = new Date(ctx.now()).toISOString();
      const policy = { ...body, updatedAt: nowIso, updatedBy: actor.email };
      await ctx.db.write(`policies/${body.id}`, policy);
      await recordAuditEvent(ctx, {
        traceId: newTraceId(),
        action: 'policy.updated',
        summary: `Updated legal policy ${body.id}`,
        actor,
        policyIds: [body.id],
      });
      return { ok: true, policy };
    },
  });
}
