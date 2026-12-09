import { runApiRoute } from '@/lib/legal/route.mjs';
import { listCopilotMessages, sendCopilotMessage } from '@/lib/desk-core/copilot-chat.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    handler: async ({ ctx, actor }) => {
      const sp = new URL(req.url).searchParams;
      return listCopilotMessages(ctx, actor, {
        before: sp.get('before') || '',
        since: sp.get('since') || '',
        limit: Number(sp.get('limit') || 50),
      });
    },
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      return sendCopilotMessage(ctx, actor, { text: body.text, context: body.context || null });
    },
  });
}
