import { runApiRoute } from '@/lib/legal/route.mjs';
import { updateObligation } from '@/lib/legal/obligations.mjs';

export const dynamic = 'force-dynamic';

export async function PATCH(req, context) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const { id } = await context.params;
      const body = await req.json();
      return updateObligation(ctx, decodeURIComponent(id), body, actor);
    },
  });
}
