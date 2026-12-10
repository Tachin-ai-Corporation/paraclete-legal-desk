import { runApiRoute } from '@/lib/legal/route.mjs';
import { resolveIntakeAddress } from '@/lib/legal/matters.mjs';
import { recordAuditEvent, newTraceId } from '@/lib/desk-core/audit.mjs';
import {
  listCompanyPrecedents,
  listCompanySources,
  parseCsvRows,
  parseQaRows,
  resolveKnowledgeDb,
  resolveKnowledgeDeskAddon,
  searchCompanyKnowledge,
  syncAllRegisteredDriveSources,
  syncWorkspaceDriveTarget,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '@/lib/desk-core/company-knowledge.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'viewer', 'agent'],
    handler: async ({ ctx }) => {
      const url = new URL(req.url);
      const q = url.searchParams.get('q') || '';
      const category = url.searchParams.get('category') || '';
      const layer = url.searchParams.get('layer') || 'all';
      const [{ projectId }, knowledgeDesk, allSources, allPrecedents, allHits] = await Promise.all([
        resolveKnowledgeDb(ctx),
        resolveKnowledgeDeskAddon(ctx).catch(() => null),
        listCompanySources(ctx, { category }),
        listCompanyPrecedents(ctx, { category }),
        q ? searchCompanyKnowledge(ctx, { query: q, category, limit: 15 }) : [],
      ]);
      const matchLayer = (itemLayer) => layer === 'all' || (itemLayer || 'core') === layer;
      const sources = allSources.filter((s) => matchLayer(s.knowledgeLayer));
      const precedents = layer === 'pulse' ? [] : allPrecedents;
      const hits = allHits.filter((h) => matchLayer(h.knowledgeLayer || 'core'));
      return {
        hubProject: projectId,
        knowledgeDesk,
        layer,
        sources: sources.map(({ chunks: _c, ...meta }) => meta),
        precedents,
        hits,
      };
    },
  });
}

export async function POST(req) {
  return runApiRoute(req, {
    roles: ['admin', 'counsel', 'agent'],
    handler: async ({ ctx, actor }) => {
      const body = await req.json();
      const action = String(body.action || '').trim();
      const intakeAddress = await resolveIntakeAddress(ctx).catch(() => '');

      if (action === 'sync_drive') {
        if (!body.drive) return { error: 'drive link or id is required', status: 400 };
        const res = await syncWorkspaceDriveTarget(ctx, {
          mailbox: intakeAddress,
          target: body.drive,
          category: body.category || '',
          freshnessDays: body.freshnessDays,
          importQa: Boolean(body.qaSheet || body.importQa),
          force: Boolean(body.force),
          isSimulation: Boolean(body.isSimulation),
          actor: actor?.email || 'counsel',
        });
        await recordAuditEvent(ctx, {
          traceId: newTraceId(),
          action: 'knowledge.drive_synced',
          summary: `Synced Drive target ${res.targetId} (${res.syncedSources.length} sources, ${res.importedPrecedents} Q&A precedents)`,
          actor,
          meta: res,
        });
        return { ok: true, ...res };
      }

      if (action === 'sync_all') {
        const res = await syncAllRegisteredDriveSources(ctx, {
          mailbox: intakeAddress,
          actor: actor?.email || 'counsel',
          force: Boolean(body.force),
        });
        return { ok: true, ...res };
      }

      if (action === 'add_precedent') {
        const precedent = await upsertCompanyPrecedent(ctx, {
          question: body.question,
          approvedAnswer: body.approvedAnswer || body.answer,
          category: body.category || 'general',
          topic: body.topic || '',
          fallbackPosition: body.fallbackPosition || '',
          sourceDocIds: Array.isArray(body.sourceDocIds) ? body.sourceDocIds : [],
          sourceRef: body.sourceRef || 'legal-desk',
          sourceOrigin: actor?.role === 'agent' ? 'agent_recorded' : 'counsel_approved',
          approvedBy: actor?.email || 'counsel',
          isSimulation: Boolean(body.isSimulation),
        });
        await recordAuditEvent(ctx, {
          traceId: newTraceId(),
          action: 'knowledge.precedent_added',
          summary: `Recorded precedent "${precedent.question.slice(0, 80)}"`,
          actor,
          meta: { precedentId: precedent.id, category: precedent.category },
        });
        return { ok: true, precedent };
      }

      if (action === 'import_qa_csv') {
        const qaItems = parseQaRows(parseCsvRows(body.csv || ''), {
          defaultCategory: body.category || 'security',
          sourceRef: body.sourceRef || 'legal-desk-csv',
        });
        if (!qaItems.length) return { error: 'No Question/Answer rows parsed from csv', status: 400 };
        const precedents = [];
        for (const item of qaItems) {
          precedents.push(await upsertCompanyPrecedent(ctx, {
            ...item,
            approvedBy: item.approvedBy || actor?.email || 'counsel',
            sourceOrigin: 'csv_import',
            isSimulation: Boolean(body.isSimulation),
          }));
        }
        return { ok: true, importedCount: precedents.length, precedents };
      }

      const source = await upsertCompanySource(ctx, {
        kind: 'manual_doc',
        title: body.title,
        category: body.category || 'general',
        content: body.content || '',
        freshnessDays: body.freshnessDays,
        syncedBy: actor?.email || 'counsel',
        isSimulation: Boolean(body.isSimulation),
      });
      await recordAuditEvent(ctx, {
        traceId: newTraceId(),
        action: 'knowledge.source_added',
        summary: `Added company knowledge source "${source.title}" (${source.category})`,
        actor,
        meta: { sourceId: source.id, category: source.category },
      });
      return { ok: true, source };
    },
  });
}
