import { NextResponse } from 'next/server';
import { getRuntime } from './runtime.mjs';
import { authenticateRequest, requireRole } from '../desk-core/auth.mjs';
import { ConflictError } from '../desk-core/firestore.mjs';

export async function runApiRoute(req, { roles = null, handler }) {
  try {
    const ctx = await getRuntime();
    const actor = await authenticateRequest(req, ctx, {
      deskName: 'Legal Desk',
      iapAudienceEnv: 'LEGAL_DESK_IAP_AUDIENCE',
    });
    if (roles) {
      requireRole(actor, roles);
    }
    const result = await handler({ ctx, actor, req });
    if (result instanceof Response) return result;
    return NextResponse.json(result, { status: result?.status && result?.error ? result.status : 200 });
  } catch (err) {
    if (err instanceof ConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    return NextResponse.json({ error: err?.message || 'Internal server error' }, { status });
  }
}

export async function runCronRoute(req, handler) {
  try {
    const ctx = await getRuntime();
    const cronHeader = req.headers.get('x-cloudscheduler') || req.headers.get('x-appengine-cron') || '';
    const token = process.env.LEGAL_DESK_INTERNAL_CRON_TOKEN || '';
    const authHeader = req.headers.get('authorization') || '';
    const authorized =
      Boolean(cronHeader) ||
      (token && authHeader === `Bearer ${token}`) ||
      Boolean(req.headers.get('x-goog-iap-jwt-assertion'));

    if (!authorized) {
      const actor = await authenticateRequest(req, ctx, {
        deskName: 'Legal Desk',
        iapAudienceEnv: 'LEGAL_DESK_IAP_AUDIENCE',
      });
      requireRole(actor, ['admin', 'agent']);
    }
    const result = await handler({ ctx, req });
    return NextResponse.json(result);
  } catch (err) {
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    return NextResponse.json({ error: err?.message || 'Cron execution failed' }, { status });
  }
}
