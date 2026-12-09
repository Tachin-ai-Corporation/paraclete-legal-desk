import { runApiRoute } from '@/lib/legal/route.mjs';
import { createMatter } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return createMatter(
        ctx,
        {
          ...body,
          isSimulation: true,
          intakeChannel: body.intakeChannel || 'simulation',
          wakeAgent: body.wakeAgent !== false,
        },
        actor,
      );
    },
  });
}
