import { runApiRoute } from '@/lib/legal/route.mjs';
import { listUsers, upsertUser } from '@/lib/legal/users.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx }) => listUsers(ctx),
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return upsertUser(ctx, body, actor);
    },
  });
}
