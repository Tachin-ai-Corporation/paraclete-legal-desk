import { runApiRoute } from '@/lib/legal/route.mjs';
import { checkObligationConflicts } from '@/lib/legal/obligations.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const sp = new URL(req.url).searchParams;
      return checkObligationConflicts(ctx, { query: sp.get('query') || sp.get('q') || '' });
    },
  });
}
