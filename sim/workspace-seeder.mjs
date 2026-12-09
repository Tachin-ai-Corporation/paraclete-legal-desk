// sim/workspace-seeder.mjs: Seeds and snapshots read-only Google Docs & Sheets fixtures in
// the canary Workspace account's Drive via Domain-Wide Delegation, and cleans up all test artifacts.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACE_DOCS, WORKSPACE_SHEETS } from './departments/legal-advisor/playbook.mjs';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DOCS_URL = 'https://docs.googleapis.com/v1/documents';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
];

const SIM_DRIVE_NAME_MARKERS = ['[SIM]', 'SIM-MAT-', 'Acme Analytics', 'Northstar Bio', 'Orbit Cloud', 'CloudHost', 'VP Engineering'];

function stateFilePath(repoRoot, department) {
  return join(repoRoot, '.local', 'sim', `${department}-fixtures.json`);
}

function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

async function mintDwdToken({ gcpToken, dwdSigner, workspaceAccount, scopes = WORKSPACE_SCOPES, fetchImpl = fetch }) {
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: dwdSigner,
    sub: workspaceAccount,
    scope: scopes.join(' '),
    aud: OAUTH_TOKEN_URL,
    iat,
    exp: iat + 3600,
  };
  const signRes = await fetchImpl(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(dwdSigner)}:signJwt`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${gcpToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: JSON.stringify(claims) }),
    },
  );
  if (!signRes.ok) {
    throw new Error(`DWD signJwt failed (${signRes.status}): ${await signRes.text()}`);
  }
  const { signedJwt } = await signRes.json();
  const tokRes = await fetchImpl(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt }).toString(),
  });
  if (!tokRes.ok) {
    throw new Error(`DWD OAuth exchange failed (${tokRes.status}): ${await tokRes.text()}`);
  }
  const { access_token } = await tokRes.json();
  return access_token;
}

async function createAndPopulateDoc(token, title, content, fetchImpl = fetch) {
  const createRes = await fetchImpl(DOCS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  if (!createRes.ok) throw new Error(`Create Doc failed (${createRes.status}): ${await createRes.text()}`);
  const created = await createRes.json();
  const docId = created.documentId;

  const updRes = await fetchImpl(`${DOCS_URL}/${encodeURIComponent(docId)}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ insertText: { location: { index: 1 }, text: content } }] }),
  });
  if (!updRes.ok) throw new Error(`Populate Doc failed (${updRes.status}): ${await updRes.text()}`);
  return docId;
}

async function createAndPopulateSheet(token, title, headers, rows, fetchImpl = fetch) {
  const createRes = await fetchImpl(SHEETS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ properties: { title } }),
  });
  if (!createRes.ok) throw new Error(`Create Sheet failed (${createRes.status}): ${await createRes.text()}`);
  const created = await createRes.json();
  const sheetId = created.spreadsheetId;

  const values = [headers, ...rows];
  const updRes = await fetchImpl(
    `${SHEETS_URL}/${encodeURIComponent(sheetId)}/values/Sheet1!A1:F${values.length}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    },
  );
  if (!updRes.ok) throw new Error(`Populate Sheet failed (${updRes.status}): ${await updRes.text()}`);
  return sheetId;
}

export async function snapshotDriveFile(tokenOrGetToken, fileId, fetchImpl = fetch) {
  const resolveTok = async (force = false) =>
    typeof tokenOrGetToken === 'function' ? tokenOrGetToken(force) : tokenOrGetToken;
  let tok = await resolveTok(false);
  let metaRes = await fetchImpl(
    `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,version`,
    { headers: { Authorization: `Bearer ${tok}` } },
  );
  if (metaRes.status === 401 && typeof tokenOrGetToken === 'function') {
    tok = await resolveTok(true);
    metaRes = await fetchImpl(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,modifiedTime,version`,
      { headers: { Authorization: `Bearer ${tok}` } },
    );
  }
  if (!metaRes.ok) throw new Error(`Snapshot Drive metadata failed for ${fileId} (${metaRes.status})`);
  const meta = await metaRes.json();
  let textHash = '';
  if (meta.mimeType === 'application/vnd.google-apps.document') {
    const expRes = await fetchImpl(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/export?mimeType=text/plain`,
      { headers: { Authorization: `Bearer ${tok}` } },
    );
    if (expRes.ok) textHash = sha256(await expRes.text());
  } else if (meta.mimeType === 'application/vnd.google-apps.spreadsheet') {
    const expRes = await fetchImpl(
      `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}/export?mimeType=text/csv`,
      { headers: { Authorization: `Bearer ${tok}` } },
    );
    if (expRes.ok) textHash = sha256(await expRes.text());
  }
  return {
    id: fileId,
    name: meta.name,
    modifiedTime: meta.modifiedTime,
    version: meta.version || '',
    sha256: textHash,
  };
}

export async function ensureDepartmentFixtures({
  repoRoot,
  department,
  gcpToken,
  getGcpToken = null,
  projectId,
  workspaceAccount,
  dwdSigner,
  fetchImpl = fetch,
}) {
  const signer = dwdSigner || `paraclete-dwd@${projectId}.iam.gserviceaccount.com`;
  let cachedDwd = '';
  let cachedAt = 0;
  const getDwdToken = async (forceRefresh = false) => {
    if (!forceRefresh && cachedDwd && Date.now() - cachedAt < 45 * 60_000) return cachedDwd;
    const gcp = getGcpToken ? await getGcpToken(forceRefresh) : gcpToken;
    cachedDwd = await mintDwdToken({ gcpToken: gcp, dwdSigner: signer, workspaceAccount, fetchImpl });
    cachedAt = Date.now();
    return cachedDwd;
  };
  const token = await getDwdToken(false);

  const file = stateFilePath(repoRoot, department);
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { docs: {} };
  if (!state.docs) state.docs = {};

  const snapshots = {};
  for (const item of WORKSPACE_DOCS) {
    let id = state.docs[item.key];
    if (id) {
      try {
        snapshots[id] = await snapshotDriveFile(getDwdToken, id, fetchImpl);
        continue;
      } catch {
        id = null;
      }
    }
    id = await createAndPopulateDoc(await getDwdToken(), item.title, item.content, fetchImpl);
    state.docs[item.key] = id;
    snapshots[id] = await snapshotDriveFile(getDwdToken, id, fetchImpl);
  }

  for (const sheet of WORKSPACE_SHEETS) {
    let id = state.docs[sheet.key];
    if (id) {
      try {
        snapshots[id] = await snapshotDriveFile(getDwdToken, id, fetchImpl);
        continue;
      } catch {
        id = null;
      }
    }
    id = await createAndPopulateSheet(await getDwdToken(), sheet.title, sheet.headers, sheet.rows, fetchImpl);
    state.docs[sheet.key] = id;
    snapshots[id] = await snapshotDriveFile(getDwdToken, id, fetchImpl);
  }

  mkdirSync(join(repoRoot, '.local', 'sim'), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  return { docs: state.docs, snapshots, token, getToken: getDwdToken };
}

export async function snapshotFixturesMap({ docs = {}, token, getToken = null, fetchImpl = fetch }) {
  const out = {};
  const tokSource = getToken || token;
  for (const id of Object.values(docs)) {
    if (id) out[id] = await snapshotDriveFile(tokSource, id, fetchImpl);
  }
  return out;
}

export async function cleanupDepartmentFixtures({
  repoRoot,
  department,
  gcpToken,
  projectId,
  workspaceAccount,
  dwdSigner,
  fetchImpl = fetch,
}) {
  const file = stateFilePath(repoRoot, department);
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { docs: {} };
  const token = await mintDwdToken({
    gcpToken,
    dwdSigner: dwdSigner || `paraclete-dwd@${projectId}.iam.gserviceaccount.com`,
    workspaceAccount,
    fetchImpl,
  });

  const idsToDelete = new Set(Object.values(state.docs || {}).filter(Boolean));
  const query = `trashed = false and (${SIM_DRIVE_NAME_MARKERS.map((m) => `name contains '${m}'`).join(' or ')})`;
  const listRes = await fetchImpl(
    `${DRIVE_FILES_URL}?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=200`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (listRes.ok) {
    const listed = await listRes.json();
    for (const f of listed?.files || []) {
      if (f?.id) idsToDelete.add(f.id);
    }
  }

  let deleted = 0;
  for (const id of idsToDelete) {
    const res = await fetchImpl(`${DRIVE_FILES_URL}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok || res.status === 404) deleted += 1;
  }
  if (existsSync(file)) rmSync(file, { force: true });
  return { deleted };
}
