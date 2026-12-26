import { BUILD_ID, BUILD_TIME } from '@/version.generated';

// Installations predating the Worker secret may have an update token in D1.
export function updateToken(env: { CF_API_TOKEN?: string }, settings: { cfApiToken?: string }) {
  return env.CF_API_TOKEN?.trim() || settings.cfApiToken?.trim() || '';
}

/** Without a name in the settings it is in the address: <name>.<subdomain>.workers.dev */
export function workerName(settings: { cfWorkerName?: string }, host: string) {
  return settings.cfWorkerName?.trim() || (host.endsWith('.workers.dev') ? host.split('.')[0] : '');
}

const REPO = 's7net/MonitorFlare-installer';
const BUNDLE_PATH = 'public/worker-bundle.js';

/**
 * raw.githubusercontent.com caches /main/ for up to 5 minutes, so an update right after a
 * push could install the previous release. Pin to the latest commit SHA, whose URL never changes.
 */
async function latestCommit(): Promise<string | undefined> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, {
      headers: { 'User-Agent': 'MonitorFlare', Accept: 'application/vnd.github.sha' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    const body = (await res.text()).trim();
    const sha = body.startsWith('{') ? JSON.parse(body).sha : body;
    if (typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha)) return sha;
  } catch {}
  return undefined;
}

// The public feed is served independently of the REST API's shared IP quota.
async function feedCommit(): Promise<string | undefined> {
  try {
    const res = await fetch(`https://github.com/${REPO}/commits/main.atom`, {
      headers: { 'User-Agent': 'MonitorFlare', Accept: 'application/atom+xml' },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return (await res.text()).match(/<id>tag:github\.com,2008:Grit::Commit\/([0-9a-f]{40})<\/id>/)?.[1];
  } catch {}
  return undefined;
}

export interface Release {
  code: string;
  buildId: string;
  commit?: string;
}

async function downloadRelease(commit?: string): Promise<Release> {
  // A new build must never reuse the previous build's cached branch response.
  const url = new URL(`https://raw.githubusercontent.com/${REPO}/${commit ?? 'main'}/${BUNDLE_PATH}`);
  if (!commit) {
    url.searchParams.set('current', BUILD_ID);
    url.searchParams.set('minute', String(Math.floor(Date.now() / 60000)));
  }
  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Could not download the release bundle (HTTP ${res.status})`);
  const code = await res.text();
  const ids = code.match(/mf-build-[0-9a-f]{12}/g);
  if (ids?.length !== 1) throw new Error('Invalid release build ID');
  const buildId = ids[0];
  if (buildId !== BUILD_ID) {
    // Both the commit endpoint and the branch URL can lag a deployment.
    const timestamp = code.match(/^var BUILD_TIME = "([^"]+)";/m)?.[1];
    if (!timestamp || !(Date.parse(timestamp) > Date.parse(BUILD_TIME))) {
      throw new Error('Release metadata is missing or older than the running build. Check again shortly.');
    }
  }
  return { code, buildId, commit };
}

export async function fetchLatestRelease(): Promise<Release> {
  const commit = await latestCommit() ?? await feedCommit();
  if (commit) {
    try {
      return await downloadRelease(commit);
    } catch {
      // Retry against the same repository when the pinned file is stale or unavailable.
    }
  }
  return downloadRelease();
}

export const CF = 'https://api.cloudflare.com/client/v4';

export interface UpdateTarget {
  apiToken: string;
  accountId?: string;
  scriptName: string;
}

export async function cfJson(url: string, apiToken: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiToken}` } });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.success) {
    throw new Error(data?.errors?.[0]?.message || `Cloudflare API error (HTTP ${res.status})`);
  }
  return data.result;
}


/**
 * Replaces the Worker script with the latest bundle from GitHub, keeping its D1 binding,
 * compatibility date and flags. Does nothing when the latest release
 * is the build already running.
 */
export async function updateWorkerFromGithub(
  target: UpdateTarget,
): Promise<{ updated: boolean; scriptName: string; buildId: string }> {
  const { apiToken, scriptName } = target;

  const release = await fetchLatestRelease();
  if (release.buildId === BUILD_ID) return { updated: false, scriptName, buildId: BUILD_ID };
  if (!scriptName) throw new Error('Worker name is not set. Enter it in Updates settings.');
  const bundleCode = release.code;

  let accountId = target.accountId;
  if (!accountId) {
    const accounts = await cfJson(`${CF}/accounts`, apiToken);
    accountId = accounts?.[0]?.id;
    if (!accountId) throw new Error('Could not detect the Cloudflare account. Enter the account ID in Updates settings.');
  }

  // GET /workers/scripts/:name returns the code itself; bindings live under /settings.
  const current = await cfJson(`${CF}/accounts/${accountId}/workers/scripts/${scriptName}/settings`, apiToken);
  const d1 = (current?.bindings || []).find((b: any) => b.type === 'd1' && b.name === 'DB');
  const d1Id = d1?.id || d1?.database_id;
  // Uploading without the DB binding would break the instance, so refuse instead.
  if (!d1Id) throw new Error(`Worker "${scriptName}" has no D1 binding named DB; not updating.`);

  const metadata = {
    main_module: 'index.js',
    compatibility_date: current.compatibility_date || '2024-09-23',
    compatibility_flags: current.compatibility_flags?.length ? current.compatibility_flags : ['nodejs_compat_v2'],
    bindings: [{ name: 'DB', type: 'd1', id: d1Id }],
    // Keep secrets set in the dashboard (e.g. SESSION_SECRET); their values cannot be re-sent.
    keep_bindings: ['secret_text', 'secret_key'],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('index.js', new Blob([bundleCode], { type: 'application/javascript+module' }), 'index.js');

  const uploadRes = await fetch(`${CF}/accounts/${accountId}/workers/scripts/${scriptName}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${apiToken}` },
    body: form,
  });
  const upload = (await uploadRes.json().catch(() => null)) as any;
  if (!uploadRes.ok || !upload?.success) {
    throw new Error(upload?.errors?.[0]?.message || `Upload failed (HTTP ${uploadRes.status})`);
  }

  return { updated: true, scriptName, buildId: release.buildId };
}
