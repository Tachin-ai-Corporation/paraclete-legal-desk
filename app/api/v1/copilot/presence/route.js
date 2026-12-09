import { runApiRoute } from '@/lib/legal/route.mjs';
import { readCopilotPresence } from '@/lib/desk-core/copilot-chat.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx, actor }) => readCopilotPresence(ctx, actor),
  });
}
