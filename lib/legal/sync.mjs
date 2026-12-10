import { createMatter, addMatterNote, resolveIntakeAddress, resolveWatchedMailbox } from './matters.mjs';
import { recordAuditEvent, newTraceId } from '../desk-core/audit.mjs';
import { wakeParacleteAgent } from '../desk-core/wake-agent.mjs';
import { AUTOMATED_LOCAL, BOUNCE_LOCAL, resolveEffectiveSender } from '../desk-core/dwd-workspace.mjs';
import { upsertCompanySource, syncAllRegisteredDriveSources } from '../desk-core/company-knowledge.mjs';

function inferMatterType(subject = '', body = '') {
  const hay = `${subject} ${body}`.toLowerCase();
  if (/\b(nda|non-disclosure|mutual confidentiality|confidentiality agreement)\b/.test(hay)) return 'nda';
  if (/\b(dsar|gdpr|ccpa|data deletion|right to erasure|delete all my data)\b/.test(hay)) return 'dsar';
  if (/\b(subprocessor|dpa|data processing addendum)\b/.test(hay)) return 'dpa';
  if (/\b(subpoena|preservation|hold notice|opposing counsel|claim|demand letter|litigation)\b/.test(hay)) return 'litigation_hold';
  if (/\b(board|consent|cap table|certificate|secretary|equity|vesting|option pool)\b/.test(hay)) return 'corporate';
  if (/\b(employment|offer letter|termination|severance|pip)\b/.test(hay)) return 'employment';
  if (/\b(msa|master services|order form|saas|vendor|indemnit|limitation of liability|sla)\b/.test(hay)) return 'msa';
  return 'general';
}

export async function getIntakeStatus(ctx) {
  const [intakeAddress, watchedMailbox] = await Promise.all([
    resolveIntakeAddress(ctx),
    resolveWatchedMailbox(ctx),
  ]);
  const state = await ctx.db.read('sync/intake_state').catch(() => null);
  return {
    intakeAddress,
    watchedMailbox,
    unifiedIntakeMode: 'single_queue',
    aliasesNote: 'All external and internal legal requests converge into this single @legal intake stream.',
    lastSyncAt: state?.lastSyncAt || null,
    lastResult: state?.lastResult || null,
    watchExpiration: state?.watchExpiration || null,
    watchStatus: state?.watchStatus || null,
  };
}

export async function syncUnifiedIntake(ctx, { trigger = 'manual', maxResults = 25, actor = null } = {}) {
  const nowIso = new Date(ctx.now()).toISOString();
  const [intakeAddress, watchedMailbox] = await Promise.all([
    resolveIntakeAddress(ctx),
    resolveWatchedMailbox(ctx),
  ]);
  let stubs = [];
  let workspaceReason = null;

  try {
    const res = await ctx.workspace.listMessages(watchedMailbox, { maxResults, q: '-in:drafts -in:sent' });
    stubs = Array.isArray(res?.messages) ? res.messages : [];
  } catch (err) {
    workspaceReason = err.message;
  }

  const ingested = [];
  const threaded = [];

  for (const stub of stubs) {
    const dedupePath = `intake_dedupe/${stub.id}`;
    const seen = await ctx.db.read(dedupePath).catch(() => null);
    if (seen) continue;

    const msg = await ctx.workspace.getMessage(watchedMailbox, stub.id);
    const sender = resolveEffectiveSender(msg, { intakeAddress, watchedMailbox });
    if (
      !sender.email
      || BOUNCE_LOCAL.test(sender.email)
      || AUTOMATED_LOCAL.test(sender.email)
      || sender.email === intakeAddress
      || sender.email === watchedMailbox
    ) {
      await ctx.db.write(dedupePath, { gmailMessageId: stub.id, skippedAutomated: true, processedAt: nowIso });
      continue;
    }

    const matchTag = String(msg.subject || '').match(/\b((?:SIM-)?MAT-\d+)\b/i);
    let targetMatter = null;
    if (msg.threadId) {
      const byThread = await ctx.db.query({
        collectionId: 'matters',
        filters: [{ field: 'gmailThreadId', op: 'EQUAL', value: msg.threadId }],
        limit: 1,
      });
      if (byThread[0]) targetMatter = byThread[0];
    }
    if (!targetMatter && matchTag) {
      const byNum = await ctx.db.query({
        collectionId: 'matters',
        filters: [{ field: 'matterNumber', op: 'EQUAL', value: matchTag[1].toUpperCase() }],
        limit: 1,
      });
      if (byNum[0]) targetMatter = byNum[0];
    }

    if (targetMatter) {
      await addMatterNote(
        ctx,
        targetMatter.id,
        { title: `Inbound reply from ${sender.email}`, body: `Subject: ${msg.subject}\n\n${msg.textBody}` },
        { email: sender.email, role: 'external' },
      );
      await wakeParacleteAgent(ctx, {
        eventKey: `reply_${targetMatter.matterNumber}_${stub.id}`,
        title: `New inbound reply on ${targetMatter.matterNumber}`,
        entityId: targetMatter.id,
        entityNumber: targetMatter.matterNumber,
        portalPath: `/matters/${targetMatter.id}`,
        summaryLine: `${sender.email}: ${msg.subject}`,
        instruction: `Review inbound reply on ${targetMatter.matterNumber} (${targetMatter.id}) and update triage/redlines/draft for counsel approval.`,
      }).catch(() => {});
      threaded.push(targetMatter.matterNumber);
    } else {
      const matterType = inferMatterType(msg.subject, msg.textBody);
      const res = await createMatter(
        ctx,
        {
          subject: msg.subject,
          body: msg.textBody,
          matterType,
          requesterEmail: sender.email,
          requesterName: sender.name,
          counterpartyEmail: sender.email,
          gmailThreadId: msg.threadId,
          gmailMessageIds: [msg.id],
          attachments: msg.attachments,
          intakeChannel: 'email',
          wakeAgent: true,
        },
        actor || { email: sender.email, role: 'system' },
      );
      ingested.push(res.matter.matterNumber);
    }

    await ctx.db.write(dedupePath, {
      gmailMessageId: stub.id,
      threadId: msg.threadId,
      processedAt: nowIso,
    });
  }

  const summary = {
    trigger,
    intakeAddress,
    watchedMailbox,
    checkedAt: nowIso,
    scanned: stubs.length,
    ingestedCount: ingested.length,
    threadedCount: threaded.length,
    ingested,
    threaded,
    workspaceReason,
  };

  const prevState = (await ctx.db.read('sync/intake_state').catch(() => null)) || {};
  await ctx.db.write('sync/intake_state', { ...prevState, lastSyncAt: nowIso, lastResult: summary });

  if (ingested.length > 0 || threaded.length > 0) {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'intake.synced',
      summary: `Unified @legal sync (${trigger}): ${ingested.length} new matters, ${threaded.length} threaded replies`,
      actor: actor || { email: 'system', role: 'system' },
    });
  }

  return summary;
}

export async function processGmailWebhook(ctx, body) {
  let decoded = null;
  if (body?.message?.data) {
    try {
      decoded = JSON.parse(Buffer.from(body.message.data, 'base64').toString('utf8'));
    } catch {
      decoded = null;
    }
  }
  const result = await syncUnifiedIntake(ctx, { trigger: 'gmail_webhook', maxResults: 15 });
  return { ok: true, decoded, result };
}

export async function renewGmailWatch(ctx) {
  const [intakeAddress, watchedMailbox] = await Promise.all([
    resolveIntakeAddress(ctx),
    resolveWatchedMailbox(ctx),
  ]);
  const topicName = process.env.LEGAL_DESK_GMAIL_WATCH_TOPIC || ctx.config.pubsubTopic || '';
  const nowIso = new Date(ctx.now()).toISOString();
  let res = { ok: false, reason: 'pubsub topic missing' };
  if (topicName && watchedMailbox) {
    try {
      const watchRes = await ctx.workspace.watchMailbox(watchedMailbox, topicName);
      res = { ok: true, expiration: watchRes.expiration || null, historyId: watchRes.historyId || null };
    } catch (err) {
      res = { ok: false, reason: err.message };
    }
  }
  const existing = (await ctx.db.read('sync/intake_state').catch(() => null)) || {};
  await ctx.db.write('sync/intake_state', {
    ...existing,
    intakeAddress,
    watchedMailbox,
    watchExpiration: res.expiration || existing.watchExpiration || null,
    watchStatus: res.ok ? 'active' : res.reason,
    watchCheckedAt: nowIso,
  });
  return res;
}

export async function syncPlaybookDoc(ctx, { docId, title = '', markdown = '', category = 'legal', isSimulation = false }, actor) {
  if (!docId) return { error: 'docId is required', status: 400 };
  let resolvedTitle = title;
  let content = String(markdown || '').trim();
  if (!content) {
    const watchedMailbox = await resolveWatchedMailbox(ctx);
    const doc = await ctx.workspace.readGoogleDocText(watchedMailbox, docId);
    resolvedTitle = resolvedTitle || doc.title || `Playbook Doc ${docId}`;
    content = doc.text;
  }
  const nowIso = new Date(ctx.now()).toISOString();
  const record = {
    id: docId,
    docId,
    title: resolvedTitle || `Playbook Doc ${docId}`,
    content,
    readOnlySource: true,
    syncedAt: nowIso,
    syncedBy: actor?.email || 'agent',
  };
  await ctx.db.write(`kb_docs/${docId}`, record);
  await upsertCompanySource(ctx, {
    kind: 'drive_doc',
    title: record.title,
    category,
    driveId: docId,
    content,
    syncedBy: actor?.email || 'agent',
    isSimulation: Boolean(isSimulation || /^\[SIM\]/i.test(record.title)),
  }).catch(() => {});
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'kb.doc_synced',
    summary: `Synced read-only Drive playbook doc ${docId} (${record.title})`,
    actor,
    meta: { docId, length: content.length },
  });
  return { ok: true, doc: { id: record.id, title: record.title, length: content.length, syncedAt: nowIso } };
}

export async function reconcileKnowledgeAndIntake(ctx, opts = {}) {
  const intake = await syncUnifiedIntake(ctx, opts);
  const watchedMailbox = await resolveWatchedMailbox(ctx).catch(() => '');
  let knowledge = { skipped: true };
  if (watchedMailbox && ctx.workspace?.listDriveFolder) {
    knowledge = await syncAllRegisteredDriveSources(ctx, { mailbox: watchedMailbox, actor: 'cron_reconcile' })
      .catch((err) => ({ error: err.message }));
  }
  return { ...intake, knowledge };
}
