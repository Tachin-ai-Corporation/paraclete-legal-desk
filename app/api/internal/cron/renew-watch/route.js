import { runCronRoute } from '@/lib/legal/route.mjs';
import { renewGmailWatch } from '@/lib/legal/sync.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return runCronRoute(req, async ({ ctx }) => renewGmailWatch(ctx));
}
