import { runApiRoute } from '@/lib/legal/route.mjs';
import { exportAuditBundle } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json().catch(() => ({}));
      return exportAuditBundle(ctx, {
        from: body.from || '',
        to: body.to || '',
        complianceTag: body.complianceTag || '',
        actor,
      });
    },
  });
}
