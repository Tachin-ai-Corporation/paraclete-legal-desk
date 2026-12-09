import { runCronRoute } from '@/lib/legal/route.mjs';
import { processGmailWebhook } from '@/lib/legal/sync.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return runCronRoute(req, async ({ ctx }) => {
    const body = await req.json().catch(() => ({}));
    return processGmailWebhook(ctx, body);
  });
}
