import { runApiRoute } from '@/lib/legal/route.mjs';
import { syncPlaybookDoc } from '@/lib/legal/sync.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return syncPlaybookDoc(ctx, body, actor);
    },
  });
}
