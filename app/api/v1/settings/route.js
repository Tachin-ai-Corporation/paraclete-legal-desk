import { runApiRoute } from '@/lib/legal/route.mjs';
import { recordAuditEvent, newTraceId } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
      const ws = (await ctx.defaultDb.read('config/workspace_account').catch(() => null)) || {};
      return {
        settings: {
          intakeAddress: org.intakeAddress || ws.account || 'legal@example.com',
          watchedMailbox: org.watchedMailbox || org.routingMailbox || ws.account || '',
          agentName: org.agentName || 'Legal Advisor',
          accessMode: org.accessMode || 'domain',
          allowedDomains: org.allowedDomains || [],
          wakeAgentOnNewMatter: org.wakeAgentOnNewMatter !== false,
          customDomain: org.customDomain || null,
          defaultUrl: org.defaultUrl || null,
        },
      };
    },
  });
}

export async function PATCH(req) {
  return runApiRoute(req, {
    roles: ['admin'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      const existing = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
      const next = {
        ...existing,
        ...(body.intakeAddress !== undefined ? { intakeAddress: String(body.intakeAddress).trim().toLowerCase() } : {}),
        ...(body.watchedMailbox !== undefined ? { watchedMailbox: String(body.watchedMailbox).trim().toLowerCase() } : {}),
        ...(body.agentName !== undefined ? { agentName: String(body.agentName).trim() } : {}),
        ...(body.accessMode !== undefined ? { accessMode: String(body.accessMode).trim() } : {}),
        ...(Array.isArray(body.allowedDomains) ? { allowedDomains: body.allowedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean) } : {}),
        ...(body.wakeAgentOnNewMatter !== undefined ? { wakeAgentOnNewMatter: Boolean(body.wakeAgentOnNewMatter) } : {}),
        updatedAt: new Date(ctx.now()).toISOString(),
        updatedBy: actor.email,
      };
      await ctx.db.write('org_settings/default', next);
      await recordAuditEvent(ctx, {
        traceId: newTraceId(),
        action: 'settings.updated',
        summary: `Updated Legal Desk settings`,
        actor,
      });
      return { ok: true, settings: next };
    },
  });
}
