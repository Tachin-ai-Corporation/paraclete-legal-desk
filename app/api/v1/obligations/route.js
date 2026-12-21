import { runApiRoute } from '@/lib/legal/route.mjs';
import { listObligations, upsertObligation } from '@/lib/legal/obligations.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const sp = new URL(req.url).searchParams;
      return listObligations(ctx, {
        matterId: sp.get('matterId') || '',
        kind: sp.get('kind') || '',
        status: sp.get('status') || '',
        days: sp.get('days') ? Number(sp.get('days')) : null,
        q: sp.get('q') || '',
        excludeClosedMatters: sp.get('excludeClosedMatters') === 'true',
        includeClosedMatters: sp.get('includeClosedMatters') === 'true',
      });
    },
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return upsertObligation(ctx, body, actor);
    },
  });
}
