import { runApiRoute } from '@/lib/legal/route.mjs';
import { cleanupSimulationData } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function DELETE(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx, actor }) => cleanupSimulationData(ctx, actor),
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx, actor }) => cleanupSimulationData(ctx, actor),
  });
}
