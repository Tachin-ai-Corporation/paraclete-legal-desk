import { runApiRoute } from '@/lib/legal/route.mjs';
import { getAuditTrace } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req, context) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const { id } = await context.params;
      return getAuditTrace(ctx, decodeURIComponent(id));
    },
  });
}
