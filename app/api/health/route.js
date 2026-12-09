import { NextResponse } from 'next/server';
import { getRuntime } from '@/lib/legal/runtime.mjs';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const ctx = await getRuntime();
    return NextResponse.json({
      ok: true,
      service: ctx.config.iapServiceName || 'legal-desk',
      db: ctx.config.dbName || 'legal-desk',
      projectId: ctx.config.projectId || null,
      now: new Date(ctx.now()).toISOString(),
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
