import { runApiRoute } from '@/lib/legal/route.mjs';
import { listMatters, createMatter } from '@/lib/legal/matters.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx, actor }) => {
      const sp = new URL(req.url).searchParams;
      return listMatters(ctx, {
        status: sp.get('status') || '',
        workQueue: sp.get('workQueue') || '',
        matterType: sp.get('matterType') || '',
        tag: sp.get('tag') || '',
        priority: sp.get('priority') || '',
        riskLevel: sp.get('riskLevel') || '',
        assignee: sp.get('assignee') || '',
        policy: sp.get('policy') || '',
        sort: sp.get('sort') || '',
        q: sp.get('q') || sp.get('search') || '',
        simulation: sp.get('simulation') ?? undefined,
        viewerEmail: actor?.email || '',
        limit: sp.get('limit') || 50,
        detail: sp.get('detail') || 'compact',
      });
    },
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return createMatter(ctx, body, actor);
    },
  });
}
