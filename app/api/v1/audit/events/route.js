import { NextResponse } from 'next/server';
import { runApiRoute } from '@/lib/legal/route.mjs';
import { queryAuditEvents, auditEventsToCsv } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx }) => {
      const sp = new URL(req.url).searchParams;
      const format = (sp.get('format') || 'json').toLowerCase();
      const detail = format === 'json' ? (sp.get('detail') || 'compact') : 'full';
      const data = await queryAuditEvents(ctx, {
        matterId: sp.get('matterId') || sp.get('matter') || '',
        traceId: sp.get('traceId') || sp.get('trace') || '',
        actorType: sp.get('actorType') || '',
        actorEmail: sp.get('actorEmail') || '',
        actionPrefix: sp.get('actionPrefix') || sp.get('action') || '',
        complianceTag: sp.get('complianceTag') || '',
        policyId: sp.get('policyId') || sp.get('policy') || '',
        sensitivity: sp.get('sensitivity') || '',
        from: sp.get('from') || '',
        to: sp.get('to') || '',
        limit: Number(sp.get('limit') || 100),
        detail,
      });

      if (format === 'ndjson') {
        const body = (data.events || []).map((e) => JSON.stringify(e)).join('\n') + '\n';
        return new NextResponse(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
      }
      if (format === 'csv') {
        const csv = auditEventsToCsv(data.events || []);
        return new NextResponse(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
      }
      return data;
    },
  });
}
