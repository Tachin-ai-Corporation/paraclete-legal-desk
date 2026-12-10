import { NextResponse } from 'next/server';
import { runApiRoute } from '@/lib/legal/route.mjs';
import {
  archiveCompanySource,
  getCompanySource,
  retireCompanyPrecedent,
} from '@/lib/desk-core/company-knowledge.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req, context) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'viewer', 'agent'],
    handler: async ({ ctx }) => {
      const { id } = await context.params;
      const source = await getCompanySource(ctx, decodeURIComponent(id));
      if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
      return { ok: true, source };
    },
  });
}

export async function PATCH(req, context) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx, actor }) => {
      const { id } = await context.params;
      const body = await req.json();
      const targetId = decodeURIComponent(id);
      if (body.itemType === 'precedent') {
        const precedent = await retireCompanyPrecedent(ctx, targetId, { reason: body.reason || `Retired by ${actor?.email}` });
        if (!precedent) return NextResponse.json({ error: 'Precedent not found' }, { status: 404 });
        return { ok: true, precedent };
      }
      const source = await archiveCompanySource(ctx, targetId);
      if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
      return { ok: true, source };
    },
  });
}
