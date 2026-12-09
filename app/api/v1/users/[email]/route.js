import { runApiRoute } from '@/lib/legal/route.mjs';
import { upsertUser, removeUser } from '@/lib/legal/users.mjs';

export const dynamic = 'force-dynamic';

export async function PATCH(req, context) {
  return runApiRoute(req, {
    roles: ['admin'],
    handler: async ({ ctx, actor }) => {
      const { email } = await context.params;
      const body = await req.json();
      return upsertUser(ctx, { ...body, email: decodeURIComponent(email) }, actor);
    },
  });
}

export async function DELETE(req, context) {
  return runApiRoute(req, {
    roles: ['admin'],
    handler: async ({ ctx, actor }) => {
      const { email } = await context.params;
      return removeUser(ctx, email, actor);
    },
  });
}
