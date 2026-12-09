import { NextResponse } from 'next/server';
import { runApiRoute } from '@/lib/legal/route.mjs';
import { findMatter, getMatterInteractions } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req, context) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const { id } = await context.params;
      const matter = await findMatter(ctx.db, decodeURIComponent(id));
      if (!matter) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
      const interactions = await getMatterInteractions(ctx, matter.id);
      return { matterId: matter.id, matterNumber: matter.matterNumber, interactions };
    },
  });
}
