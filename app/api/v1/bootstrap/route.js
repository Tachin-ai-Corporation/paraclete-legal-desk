import { runApiRoute } from '@/lib/legal/route.mjs';
import { getIntakeStatus } from '@/lib/legal/sync.mjs';
import { listMatters, resolveIntakeAddress, resolveWatchedMailbox } from '@/lib/legal/matters.mjs';
import { listObligations } from '@/lib/legal/obligations.mjs';
import { listUsers } from '@/lib/legal/users.mjs';
import { DEFAULT_LEGAL_POLICIES } from '@/lib/legal/policies.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx, actor }) => {
      const [org, inst, addons, ws, intake, recentMatters, soonObls, usersRes, savedPolicies] = await Promise.all([
        ctx.db.read('org_settings/default').catch(() => null),
        ctx.defaultDb.read('agent/instance').catch(() => null),
        ctx.defaultDb.read('config/addons').catch(() => null),
        ctx.defaultDb.read('config/workspace_account').catch(() => null),
        getIntakeStatus(ctx),
        listMatters(ctx, { limit: 100, viewerEmail: actor?.email || '' }),
        listObligations(ctx, { days: 45 }),
        listUsers(ctx).catch(() => ({ users: [] })),
        ctx.db.listCollection('policies', { pageSize: 100 }).catch(() => []),
      ]);

      const agentName = inst?.agent_name || org?.agentName || 'Legal Advisor';
      const [intakeAddress, watchedMailbox] = await Promise.all([
        resolveIntakeAddress(ctx),
        resolveWatchedMailbox(ctx),
      ]);
      const primaryDomain = org?.allowedDomains?.[0]
        || (ws?.account?.includes('@') ? ws.account.split('@')[1] : '')
        || (intakeAddress.includes('@') ? intakeAddress.split('@')[1] : 'example.com');
      const agentDashboardUrl = process.env.PARACLETE_DASHBOARD_URL
        || org?.agentDashboardUrl
        || inst?.dashboard_url
        || addons?._dashboard_url
        || '';

      const humanTeam = (usersRes?.users || [])
        .filter((u) => (u.status || 'active') !== 'disabled')
        .map((u) => ({
          email: String(u.email || '').toLowerCase(),
          name: u.name || String(u.email || '').split('@')[0],
          role: u.role || 'counsel',
          title: u.title || '',
          openAssignedCount: recentMatters.byAssignee?.[String(u.email || '').toLowerCase()] || 0,
        }))
        .filter((u) => u.email)
        .sort((a, b) => a.name.localeCompare(b.name));

      const byId = new Map(DEFAULT_LEGAL_POLICIES.map((p) => [p.id, p]));
      for (const p of savedPolicies || []) byId.set(p.id, p);

      return {
        actor,
        org: {
          ...(org || {}),
          agentName,
          agentDashboardUrl,
          intakeAddress,
          watchedMailbox,
          primaryDomain,
        },
        agentName,
        intake,
        team: humanTeam,
        byAssignee: recentMatters.byAssignee || {},
        policies: [...byId.values()],
        addons: addons || {},
        usersCount: humanTeam.length,
        counts: {
          matters: recentMatters.total || 0,
          open: recentMatters.counts?.open || 0,
          needsCounsel: (recentMatters.counts?.needs_counsel || 0) + (recentMatters.counts?.quarantine || 0),
          upcomingObligations: soonObls.total || 0,
        },
      };
    },
  });
}
