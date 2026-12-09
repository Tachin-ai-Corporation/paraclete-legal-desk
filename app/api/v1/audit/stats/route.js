import { runApiRoute } from '@/lib/legal/route.mjs';
import { getAuditStats } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const sp = new URL(req.url).searchParams;
      return getAuditStats(ctx, { days: Number(sp.get('days') || 30) });
    },
  });
}
