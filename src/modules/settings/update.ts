const REPO = 's7net/MonitorFlare-installer';
const BUNDLE_PATH = 'public/worker-bundle.js';

/**
 * raw.githubusercontent.com caches /main/ for up to 5 minutes, so an update right after a
 * push could install the previous release. Pin to the latest commit SHA, whose URL never changes.
 */
async function latestBundleUrl(): Promise<string> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, {
      headers: { 'User-Agent': 'MonitorFlare', Accept: 'application/vnd.github.sha' },
    });
    const sha = (await res.text()).trim();
    if (res.ok && /^[0-9a-f]{40}$/.test(sha)) return `https://raw.githubusercontent.com/${REPO}/${sha}/${BUNDLE_PATH}`;
  } catch {}
  // shortcut: GitHub API unavailable or rate-limited (60/h per IP); fall back to the cached branch URL.
  return `https://raw.githubusercontent.com/${REPO}/main/${BUNDLE_PATH}`;
}
const CF = 'https://api.cloudflare.com/client/v4';

export interface UpdateTarget {
  apiToken: string;
  accountId?: string;
  scriptName: string;
}

async function cfJson(url: string, apiToken: string): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiToken}` } });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok || !data?.success) {
    throw new Error(data?.errors?.[0]?.message || `Cloudflare API error (HTTP ${res.status})`);
  }
  return data.result;
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash of the bundle last installed by an update, so the cron can skip unchanged releases. */
async function getAppliedHash(db: D1Database): Promise<string | undefined> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'applied_bundle_hash'").first<{ value: string }>();
  return row?.value;
}

async function setAppliedHash(db: D1Database, hash: string): Promise<void> {
  await db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('applied_bundle_hash', ?)").bind(hash).run();
}

/**
 * Replaces the Worker script with the latest bundle from GitHub, keeping its D1 binding,
 * compatibility date and flags. With onlyIfChanged, does nothing when the bundle hash
 * matches the last one installed.
 */
export async function updateWorkerFromGithub(
  db: D1Database,
  target: UpdateTarget,
  onlyIfChanged = false,
): Promise<{ updated: boolean; scriptName: string }> {
  const { apiToken, scriptName } = target;
  if (!scriptName) throw new Error('Worker name is not set. Enter it in Updates settings.');

  const bundleRes = await fetch(await latestBundleUrl());
  if (!bundleRes.ok) throw new Error(`Could not download the release bundle (HTTP ${bundleRes.status})`);
  const bundleCode = await bundleRes.text();
  const hash = await sha256(bundleCode);
  if (onlyIfChanged && hash === (await getAppliedHash(db))) return { updated: false, scriptName };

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

  await setAppliedHash(db, hash);
  return { updated: true, scriptName };
}
