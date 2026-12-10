#!/usr/bin/env node
// sim/runner.mjs: Standalone closed-loop live simulation runner for Paraclete departmental roles
// and co-hosted Desk add-ons against a canary GCP + Google Workspace instance.

import { pathToFileURL } from 'node:url';
import { parseArgs as parseOptions } from 'node:util';
import { simContext, pollUntil } from './instance-env.mjs';
import { selectScenarios } from './departments/legal-advisor/scenarios.mjs';
import { ensureDepartmentFixtures, snapshotFixturesMap, cleanupDepartmentFixtures } from './workspace-seeder.mjs';
import { createWorkerTokenProvider, deskRequest, performCounselDecision } from './human-actor.mjs';
import { scoreScenarioResult, summarizeRun } from './metrics.mjs';

export const USAGE = [
  'Usage: node sim/runner.mjs --department <legal-advisor> [--wave <1|2|3|all>] [--scenario <id>] [--timeout <sec>] [--reuse-existing] [--json]',
  '       node sim/runner.mjs --department <legal-advisor> --cleanup-only [--json]',
].join('\n');

export function parseArgs(argv) {
  let parsed;
  try {
    parsed = parseOptions({
      args: argv,
      allowPositionals: false,
      options: {
        department: { type: 'string' },
        wave: { type: 'string' },
        scenario: { type: 'string' },
        timeout: { type: 'string' },
        'reuse-existing': { type: 'boolean' },
        'cleanup-only': { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    return { error: err.message };
  }
  const { values } = parsed;
  if (values.help) return { help: true };
  const department = String(values.department || 'legal-advisor').trim();
  if (department !== 'legal-advisor') return { error: `Unsupported department '${department}' (currently: legal-advisor)` };
  const timeoutSec = values.timeout ? Number(values.timeout) : 900;
  if (!Number.isFinite(timeoutSec) || timeoutSec < 10) return { error: '--timeout must be >= 10 seconds' };
  return {
    department,
    wave: values.wave || 'all',
    scenarioId: values.scenario || '',
    timeoutMs: timeoutSec * 1000,
    reuseExisting: values['reuse-existing'] === true,
    cleanupOnly: values['cleanup-only'] === true,
    json: values.json === true,
  };
}

async function countVmToolSteps(sim, workDoc) {
  if (!workDoc) return 0;
  let total = 0;
  for (const r of workDoc._cp_progress?.allResults || []) {
    const matches = String(r?.result || '').match(/\[TOOL\]/g);
    if (matches) total += matches.length;
  }
  const seen = new Set([workDoc.id].filter(Boolean));
  let queue = (workDoc.children || []).filter((id) => id && !seen.has(id)).map((id) => ({ id, depth: 1 }));
  while (queue.length > 0) {
    const batch = queue.splice(0, queue.length);
    const docs = await Promise.all(batch.map(({ id }) => sim.hostDb.read(`work/${id}`).catch(() => null)));
    for (let i = 0; i < batch.length; i++) {
      const doc = docs[i];
      const depth = batch[i].depth;
      if (!doc || seen.has(batch[i].id)) continue;
      seen.add(batch[i].id);
      const matches = String(doc.output || '').match(/\[TOOL\]/g);
      if (matches) total += matches.length;
      if (depth < 2 && Array.isArray(doc.children)) {
        for (const cid of doc.children) {
          if (cid && !seen.has(cid)) queue.push({ id: cid, depth: depth + 1 });
        }
      }
    }
  }
  return total;
}

const TERMINAL_MISSION_STATUSES = new Set(['complete', 'archived', 'failed', 'blocked']);

async function waitForIdleWorkQueue(sim, { timeoutMs }) {
  await pollUntil(
    async () => {
      const [active, queued] = await Promise.all([
        sim.hostDb.query({ collectionId: 'work', filters: [{ field: 'status', op: 'EQUAL', value: 'active' }], limit: 5 }).catch(() => []),
        sim.hostDb.query({ collectionId: 'work', filters: [{ field: 'status', op: 'EQUAL', value: 'queued' }], limit: 5 }).catch(() => []),
      ]);
      return active.length === 0 && queued.length === 0 ? true : undefined;
    },
    { timeoutMs, intervalMs: 5000, sleep: sim.sleep, now: sim.now },
  );
}

async function waitForMatterPreparation(sim, { workerUrl, getToken, matterId, timeoutMs }) {
  let trackedMissionId = null;
  let lastWorkDoc = null;

  const res = await pollUntil(
    async () => {
      if (!trackedMissionId) {
        const intakes = await sim.hostDb.query({
          collectionId: 'intake',
          filters: [{ field: 'source_meta.matter_id', op: 'EQUAL', value: matterId }],
          limit: 5,
        }).catch(() => []);
        const consumedBy = intakes[0]?.consumed_by;
        if (consumedBy) trackedMissionId = consumedBy;
      }
      if (trackedMissionId) {
        lastWorkDoc = await sim.hostDb.read(`work/${trackedMissionId}`).catch(() => null);
        if (lastWorkDoc && TERMINAL_MISSION_STATUSES.has(lastWorkDoc.status)) {
          const [detail, vmToolSteps] = await Promise.all([
            deskRequest({ workerUrl, getToken, path: `/api/v1/matters/${encodeURIComponent(matterId)}` }),
            countVmToolSteps(sim, lastWorkDoc),
          ]);
          return {
            detail,
            vmToolSteps,
            missionId: trackedMissionId,
            missionStatus: lastWorkDoc.status,
          };
        }
        return undefined;
      }
      const detail = await deskRequest({ workerUrl, getToken, path: `/api/v1/matters/${encodeURIComponent(matterId)}` });
      if (detail?.matter?.status === 'quarantine' && (detail?.matter?.agentActions?.length || 0) >= 1) {
        return { detail, vmToolSteps: 0, missionId: null, missionStatus: 'quarantine' };
      }
      return undefined;
    },
    { timeoutMs, intervalMs: 5000, sleep: sim.sleep, now: sim.now },
  );
  if (res.done) return res.value;
  const [detail, vmToolSteps] = await Promise.all([
    deskRequest({ workerUrl, getToken, path: `/api/v1/matters/${encodeURIComponent(matterId)}` }),
    countVmToolSteps(sim, lastWorkDoc),
  ]);
  return {
    detail,
    vmToolSteps,
    missionId: trackedMissionId,
    missionStatus: lastWorkDoc?.status || 'timeout',
  };
}

export async function runSimulation(args, deps = {}) {
  const sim = simContext(deps);
  const instance = sim.instance;
  const db = sim.hostDb;

  const [addonsDoc, wsDoc] = await Promise.all([
    db.read('config/addons'),
    db.read('config/workspace_account'),
  ]);
  const addon = addonsDoc?.legal_desk;
  if (!addon?.installed || !(addon.worker_url || addon.url)) {
    throw new Error('legal_desk add-on is not installed in config/addons on canary.');
  }
  const workerUrl = addon.worker_url || addon.url;
  const workspaceAccount = wsDoc?.account;
  if (!workspaceAccount) {
    throw new Error('config/workspace_account is missing on canary; set up Workspace account first.');
  }

  const getToken = createWorkerTokenProvider(sim, { projectId: instance.PROJECT_ID, workerUrl });
  const gcpToken = await sim.getAccessToken(true);

  if (args.cleanupOnly) {
    const [deskCleanup, driveCleanup] = await Promise.all([
      deskRequest({ workerUrl, getToken, method: 'POST', path: '/api/internal/sim-cleanup' }),
      cleanupDepartmentFixtures({
        repoRoot: sim.repoRoot,
        department: args.department,
        gcpToken,
        projectId: instance.PROJECT_ID,
        workspaceAccount,
      }),
    ]);
    return { ok: true, cleanupOnly: true, deskCleanup, driveCleanup };
  }

  const scenarios = selectScenarios({ wave: args.wave, scenarioId: args.scenarioId });
  if (!scenarios.length) throw new Error('No matching scenarios selected.');

  const fixtures = await ensureDepartmentFixtures({
    repoRoot: sim.repoRoot,
    department: args.department,
    gcpToken,
    getGcpToken: (force) => sim.getAccessToken(force),
    projectId: instance.PROJECT_ID,
    workspaceAccount,
  });

  if (fixtures.docs.playbook_doc) {
    await deskRequest({
      workerUrl,
      getToken,
      method: 'POST',
      path: '/api/v1/kb/sync-doc',
      body: { docId: fixtures.docs.playbook_doc, title: '[SIM] Corporate Legal Playbook', category: 'legal', isSimulation: true },
    });
  }

  for (const syncItem of [
    { key: 'product_architecture_spec', category: 'product', qaSheet: false },
    { key: 'security_posture_doc', category: 'security', qaSheet: false },
    { key: 'security_qa_sheet', category: 'security', qaSheet: true },
  ]) {
    const driveId = fixtures.docs[syncItem.key];
    if (!driveId) continue;
    await deskRequest({
      workerUrl,
      getToken,
      method: 'POST',
      path: '/api/v1/knowledge',
      body: {
        action: 'sync_drive',
        drive: driveId,
        category: syncItem.category,
        qaSheet: syncItem.qaSheet,
        force: true,
        isSimulation: true,
      },
    });
  }

  const existingSimMatters = args.reuseExisting
    ? (await deskRequest({ workerUrl, getToken, path: '/api/v1/matters?simulation=true&limit=100' }))?.matters || []
    : [];

  const results = [];
  for (const sc of scenarios) {
    let matterId = null;
    if (args.reuseExisting) {
      const hit = existingSimMatters.find((m) => m.simulationScenarioId === sc.id);
      if (hit?.id) matterId = hit.id;
    }

    if (!matterId) {
      await waitForIdleWorkQueue(sim, { timeoutMs: args.timeoutMs });

      if (sc.seedObligation) {
        await deskRequest({
          workerUrl,
          getToken,
          method: 'POST',
          path: '/api/v1/obligations',
          body: { ...sc.seedObligation, isSimulation: true },
        });
      }

      const injected = await deskRequest({
        workerUrl,
        getToken,
        method: 'POST',
        path: '/api/v1/intake/simulate',
        body: {
          title: sc.title,
          matterType: sc.matterType,
          priority: sc.priority,
          requesterEmail: sc.requesterEmail,
          requesterName: sc.requesterName,
          body: sc.buildBody(fixtures.docs),
          driveDocIds: (sc.fixtureKeys || []).map((k) => fixtures.docs[k]).filter(Boolean),
          simulationScenarioId: sc.id,
          wakeAgent: true,
        },
      });
      matterId = injected.matter.id;
    }

    const prep = await waitForMatterPreparation(sim, { workerUrl, getToken, matterId, timeoutMs: args.timeoutMs });
    let detail = prep.detail;

    const alreadyDecided = args.reuseExisting && (detail?.matter?.humanActions?.length || 0) > 0;
    if (sc.humanDecision && !alreadyDecided && (detail?.matter?.activeDraft || sc.humanDecision.decision !== 'approve_draft')) {
      try {
        await performCounselDecision({ workerUrl, getToken, matterId, decisionPayload: sc.humanDecision });
        detail = await deskRequest({ workerUrl, getToken, path: `/api/v1/matters/${encodeURIComponent(matterId)}` });
      } catch (err) {
        if (!args.json) sim.warn(`[WARN] ${sc.id} counsel decision note: ${err.message}`);
      }
    }

    const [obls, auditVerify, afterSnaps] = await Promise.all([
      deskRequest({ workerUrl, getToken, path: `/api/v1/obligations?matterId=${encodeURIComponent(matterId)}` }),
      deskRequest({ workerUrl, getToken, path: '/api/v1/audit/verify' }),
      snapshotFixturesMap({ docs: fixtures.docs, token: fixtures.token, getToken: fixtures.getToken }),
    ]);

    const scored = scoreScenarioResult({
      scenario: sc,
      matter: detail.matter,
      interactions: detail.interactions || [],
      obligations: obls.obligations || [],
      driveSnapshotsBefore: fixtures.snapshots,
      driveSnapshotsAfter: afterSnaps,
      auditVerify,
      vmToolSteps: prep.vmToolSteps,
    });
    results.push({ ...scored, missionId: prep.missionId, missionStatus: prep.missionStatus });
  }

  return {
    department: args.department,
    wave: args.wave,
    summary: summarizeRun(results),
    results,
  };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }
  if (args.error) {
    process.stderr.write(`sim: ${args.error}\n${USAGE}\n`);
    process.exit(2);
  }
  runSimulation(args)
    .then((report) => {
      if (args.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else if (report.cleanupOnly) {
        process.stdout.write(`Simulation cleanup complete: ${JSON.stringify(report)}\n`);
      } else {
        process.stdout.write(`Simulation ${report.department} (wave ${report.wave}): ${report.summary.passed}/${report.summary.total} passed, maxHER=${report.summary.maxHer}\n`);
        for (const r of report.results) {
          process.stdout.write(`- ${r.scenarioId}: ${r.passed ? 'PASS' : 'FAIL'} HER=${r.her.her} ${r.failures.join(', ')}\n`);
        }
      }
      process.exitCode = report.cleanupOnly || report.summary?.allPassed ? 0 : 1;
    })
    .catch((err) => {
      process.stderr.write(`sim: ${err.message}\n`);
      process.exitCode = 1;
    });
}
