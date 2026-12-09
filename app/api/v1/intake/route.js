import { runApiRoute } from '@/lib/legal/route.mjs';
import { getIntakeStatus, syncUnifiedIntake } from '@/lib/legal/sync.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => getIntakeStatus(ctx),
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => syncUnifiedIntake(ctx, { trigger: 'manual', actor }),
  });
}
