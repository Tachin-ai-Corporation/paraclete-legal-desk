// lib/legal/runtime.mjs: shared server context for paraclete-legal-desk (named Firestore
// `legal-desk`, host Paraclete `(default)` DB, GCS bucket, and DWD Workspace client).

import { createFirestoreClient, resolveRuntimeConfig } from '../desk-core/firestore.mjs';
import { createStorageClient } from '../desk-core/storage.mjs';
import { createWorkspaceClient } from '../desk-core/dwd-workspace.mjs';

let cachedRuntimePromise = null;

export async function getRuntime() {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = (async () => {
      const config = await resolveRuntimeConfig({ prefix: 'LEGAL_DESK', defaultName: 'legal-desk' });
      const db = createFirestoreClient({ projectId: config.projectId, databaseId: config.dbName });
      const defaultDb = createFirestoreClient({ projectId: config.projectId, databaseId: '(default)' });
      const storage = createStorageClient({ bucket: config.bucket, serviceAccount: config.serviceAccount });
      const workspace = createWorkspaceClient({ dwdSigner: config.dwdSigner });
      return { config, db, defaultDb, storage, workspace, now: () => Date.now() };
    })();
  }
  return cachedRuntimePromise;
}
