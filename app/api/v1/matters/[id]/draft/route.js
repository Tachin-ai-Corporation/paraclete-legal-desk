import { NextResponse } from 'next/server';
import { runApiRoute } from '@/lib/legal/route.mjs';
import { saveMatterDraft } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req, context) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const { id } = await context.params;
      const body = await req.json();
      const data = await saveMatterDraft(ctx, decodeURIComponent(id), body, actor);
      if (!data) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
      return data;
    },
  });
}
