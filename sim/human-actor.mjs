// sim/human-actor.mjs: Simulates human counsel / admin 1-click interactions against the live
// departmental desk worker API using genuine Google OIDC tokens via gcloud.

export async function getWorkerIdToken(sim, { projectId, workerUrl, serviceAccount = '' }) {
  const sa = serviceAccount || `legal-desk@${projectId}.iam.gserviceaccount.com`;
  const res = await sim.gcloud([
    'auth',
    'print-identity-token',
    `--impersonate-service-account=${sa}`,
    `--audiences=${workerUrl}`,
    '--include-email',
  ]);
  if (res.code !== 0) {
    throw new Error(`Failed to mint OIDC token for ${workerUrl}: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

export function createWorkerTokenProvider(sim, { projectId, workerUrl, serviceAccount = '' }) {
  let cached = '';
  let cachedAt = 0;
  return async function getToken(forceRefresh = false) {
    if (!forceRefresh && cached && sim.now() - cachedAt < 45 * 60_000) return cached;
    cached = await getWorkerIdToken(sim, { projectId, workerUrl, serviceAccount });
    cachedAt = sim.now();
    return cached;
  };
}

export async function deskRequest({ workerUrl, token, getToken = null, method = 'GET', path, body = null, fetchImpl = fetch }) {
  const send = async (tok) => fetchImpl(`${workerUrl.replace(/\/+$/, '')}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${tok}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  let tok = getToken ? await getToken() : token;
  let res = await send(tok);
  if (res.status === 401 && getToken) {
    tok = await getToken(true);
    res = await send(tok);
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const err = new Error(`Desk ${method} ${path} failed (${res.status}): ${json?.error || text}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

export async function performCounselDecision({ workerUrl, token, getToken = null, matterId, decisionPayload, fetchImpl = fetch }) {
  return deskRequest({
    workerUrl,
    token,
    getToken,
    method: 'POST',
    path: `/api/v1/matters/${encodeURIComponent(matterId)}/decisions`,
    body: decisionPayload,
    fetchImpl,
  });
}
