// lib/desk-core/wake-agent.mjs: sends a structured wakeup intake request to host Paraclete
// `(default)/intake` so Paraclete's brain executes the departmental prep workflow.

import { ConflictError } from './firestore.mjs';

export async function wakeParacleteAgent(
  ctx,
  {
    prefix = 'legal-desk',
    sourceName = 'Legal Desk',
    eventKey,
    title,
    entityId,
    entityNumber,
    portalPath = '',
    summaryLine = '',
    instruction,
    meta = {},
  },
) {
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  if (org.wakeAgentOnNewMatter === false || org.wakeAgentOnNewTicket === false) {
    return { skipped: true };
  }

  const cleanKey = String(eventKey || `${entityId}-${Date.now()}`).replace(/[^A-Za-z0-9_-]/g, '_');
  const intakeId = `i-${prefix}-${cleanKey}`;
  const basePortal = org.customDomain ? `https://${org.customDomain}` : (org.defaultUrl || '');
  const portalUrl = portalPath && basePortal ? `${basePortal}${portalPath}` : '';

  const doc = {
    id: intakeId,
    source: 'dashboard',
    status: 'pending',
    created_at: new Date(ctx.now()).toISOString(),
    text: `[${sourceName}] ${title}\n${summaryLine}${portalUrl ? `\nPortal: ${portalUrl}` : ''}\n\n${instruction}`,
    attachments: [],
    source_meta: {
      automated: true,
      channel_msg_id: cleanKey,
      sender: `${prefix}-system`,
      sender_name: sourceName,
      matter_id: entityId,
      matter_number: entityNumber,
      ...meta,
    },
  };
  try {
    await ctx.defaultDb.createOnly(`intake/${intakeId}`, doc);
    return { queued: true, intakeId };
  } catch (err) {
    if (err instanceof ConflictError) return { queued: false, duplicate: true, intakeId };
    throw err;
  }
}
