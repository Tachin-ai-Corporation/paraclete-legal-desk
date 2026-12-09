import { runApiRoute } from '@/lib/legal/route.mjs';
import { getIntakeStatus } from '@/lib/legal/sync.mjs';
import { listMatters } from '@/lib/legal/matters.mjs';
import { listObligations } from '@/lib/legal/obligations.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx, actor }) => {
      const [org, inst, intake, recentMatters, soonObls] = await Promise.all([
        ctx.db.read('org_settings/default').catch(() => null),
        ctx.defaultDb.read('agent/instance').catch(() => null),
        getIntakeStatus(ctx),
        listMatters(ctx, { limit: 25 }),
        listObligations(ctx, { days: 45 }),
      ]);
      return {
        actor,
        org: org || {},
        agentName: inst?.agent_name || org?.agentName || 'Legal Advisor',
        intake,
        counts: {
          matters: recentMatters.total || 0,
          needsCounsel: (recentMatters.matters || []).filter((m) => m.status === 'needs_counsel' || m.status === 'quarantine').length,
          upcomingObligations: soonObls.total || 0,
        },
      };
    },
  });
}
