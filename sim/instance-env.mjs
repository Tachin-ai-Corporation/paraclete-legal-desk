// sim/instance-env.mjs: Standalone local GCP & canary coordinate loader for the simulation
// suite, decoupled from the main paraclete repository.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFirestoreClient } from '../lib/desk-core/firestore.mjs';

export const SIM_REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const INSTANCE_ENV_PATH = join(SIM_REPO_ROOT, '.local', 'instance.env');

export function parseEnvFile(text, source = 'instance.env') {
  const values = {};
  for (const [i, raw] of String(text || '').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) throw new Error(`${source} line ${i + 1}: expected KEY=value, got: ${line}`);
    const quoted = /^(['"])(.*)\1$/.exec(m[2]);
    values[m[1]] = quoted ? quoted[2] : m[2].replace(/\s+#.*$/, '').trim();
  }
  return values;
}

export function loadInstanceEnv({ envPath = INSTANCE_ENV_PATH } = {}) {
  if (!existsSync(envPath)) {
    throw new Error(
      `Missing ${envPath}. Copy paraclete's .local/instance.env (PROJECT_ID, REGION, ZONE, VM) into .local/instance.env.`,
    );
  }
  const values = parseEnvFile(readFileSync(envPath, 'utf8'), envPath);
  for (const key of ['PROJECT_ID', 'REGION', 'ZONE', 'VM']) {
    if (!values[key]) throw new Error(`${envPath} missing required key ${key}`);
  }
  return Object.freeze({
    PROJECT_ID: values.PROJECT_ID,
    REGION: values.REGION,
    ZONE: values.ZONE,
    VM: values.VM,
    DASHBOARD_URL: values.DASHBOARD_URL || null,
    SSH_USER: values.SSH_USER || null,
  });
}

function resolveWindowsGcloud(env = process.env) {
  const unquote = (s) => String(s).trim().replace(/^"(.*)"$/, '$1');
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  let root = env.CLOUDSDK_ROOT_DIR ? unquote(env.CLOUDSDK_ROOT_DIR) : null;
  if (!root) {
    const binDir = String(env[pathKey] || '')
      .split(';')
      .map(unquote)
      .filter(Boolean)
      .find((dir) => existsSync(win32.join(dir, 'gcloud.cmd')));
    if (!binDir) throw new Error('gcloud.cmd not found on PATH; install Google Cloud SDK or set CLOUDSDK_ROOT_DIR');
    root = win32.dirname(binDir.replace(/[\\/]+$/, ''));
  }
  const script = win32.join(root, 'lib', 'gcloud.py');
  if (!existsSync(script)) throw new Error(`${script} missing; invalid Google Cloud SDK root ${root}`);
  const bundled = win32.join(root, 'platform', 'bundledpython', 'python.exe');
  const python = env.CLOUDSDK_PYTHON ? unquote(env.CLOUDSDK_PYTHON) : (existsSync(bundled) ? bundled : 'python');
  const pythonArgs = String(env.CLOUDSDK_PYTHON_ARGS || '').split(/\s+/).filter((a) => a && a !== '-S');
  if (!env.CLOUDSDK_PYTHON_SITEPACKAGES) pythonArgs.push('-S');
  const childEnv = { ...env, CLOUDSDK_ROOT_DIR: root, [pathKey]: `${win32.join(root, 'bin', 'sdk')};${env[pathKey] || ''}` };
  delete childEnv.PYTHONHOME;
  return { file: python, args: [...pythonArgs, script], env: childEnv };
}

export function createGcloudExec({ env = process.env, platform = process.platform, spawnImpl = spawn } = {}) {
  return function gcloud(args = []) {
    return new Promise((resolve) => {
      let file = 'gcloud';
      let fullArgs = args;
      let childEnv = env;
      if (platform === 'win32') {
        const g = resolveWindowsGcloud(env);
        file = g.file;
        fullArgs = [...g.args, ...args];
        childEnv = g.env;
      }
      let stdout = '';
      let stderr = '';
      const child = spawnImpl(file, fullArgs, { env: childEnv, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (c) => { stdout += c; });
      child.stderr.on('data', (c) => { stderr += c; });
      child.on('error', (err) => resolve({ code: 127, stdout, stderr: err.message }));
      child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    });
  };
}

export async function pollUntil(fn, { timeoutMs = 900_000, intervalMs = 5000, sleep, now = Date.now } = {}) {
  const sleepFn = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const deadline = now() + timeoutMs;
  while (true) {
    const val = await fn();
    if (val !== undefined) return { done: true, value: val };
    if (now() >= deadline) return { done: false };
    await sleepFn(Math.min(intervalMs, Math.max(0, deadline - now())));
  }
}

export function simContext(deps = {}) {
  const repoRoot = deps.repoRoot || SIM_REPO_ROOT;
  const instance = deps.instance || loadInstanceEnv({ envPath: deps.instanceEnvPath || INSTANCE_ENV_PATH });
  const gcloud = deps.gcloud || createGcloudExec();
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;

  let cachedToken = '';
  let cachedAt = 0;
  const getAccessToken = async (forceRefresh = false) => {
    if (!forceRefresh && cachedToken && now() - cachedAt < 25 * 60_000) return cachedToken;
    const res = await gcloud(['auth', 'print-access-token']);
    if (res.code !== 0) throw new Error(`gcloud auth print-access-token failed: ${res.stderr || res.stdout}`);
    cachedToken = res.stdout.trim();
    cachedAt = now();
    return cachedToken;
  };

  const hostDb = deps.hostDb || createFirestoreClient({
    projectId: instance.PROJECT_ID,
    databaseId: '(default)',
    getToken: () => getAccessToken(),
  });

  return {
    repoRoot,
    instance,
    gcloud,
    sleep,
    now,
    getAccessToken,
    hostDb,
    warn: deps.warn || ((msg) => process.stderr.write(`${msg}\n`)),
  };
}
