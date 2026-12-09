import { NextResponse } from 'next/server';
import { runApiRoute } from '@/lib/legal/route.mjs';
import { getMatter, updateMatter } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req, context) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const { id } = await context.params;
      const data = await getMatter(ctx, decodeURIComponent(id));
      if (!data) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
      return data;
    },
  });
}

export async function PATCH(req, context) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const { id } = await context.params;
      const body = await req.json();
      const data = await updateMatter(ctx, decodeURIComponent(id), body, actor);
      if (!data) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
      return data;
    },
  });
}
