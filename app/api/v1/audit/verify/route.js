import { runApiRoute } from '@/lib/legal/route.mjs';
import { verifyAuditChain } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const sp = new URL(req.url).searchParams;
      return verifyAuditChain(ctx, { from: sp.get('from') || '', to: sp.get('to') || '' });
    },
  });
}
