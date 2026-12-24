import { getJson, setJson } from '@/shared/kv';
import { AuthService } from './service';
import { claimAccount, PROVIDERS, type Provider } from './accounts';

// Sign-in with OAuth2 (authorization code with PKCE). The provider's token is used once, to ask who
// signed in, and never stored. The owner registers the app, so its secret stays in this install.
interface Client { clientId: string; clientSecret: string }
interface Identity { subject: string; login: string; name: string }

const KEY = 'oauth-clients';
const COOKIE = 'mf_oauth';
const COOKIE_PATH = '/api/auth/oauth';

export const oauthClients = (db: D1Database) => getJson<Partial<Record<Provider, Client>>>(db, KEY, {});

/** An empty client ID turns the provider off; an empty secret keeps the saved one. */
export async function saveClient(db: D1Database, provider: Provider, input: { clientId?: unknown; clientSecret?: unknown }): Promise<string | undefined> {
  const clients = await oauthClients(db);
  const clientId = String(input.clientId ?? '').trim();
  const clientSecret = String(input.clientSecret ?? '').trim() || (clients[provider]?.clientId === clientId ? clients[provider]!.clientSecret : '');
  if (!clientId) delete clients[provider];
  else if (!clientSecret) return 'Enter the client secret.';
  else clients[provider] = { clientId, clientSecret };
  await setJson(db, KEY, clients);
  return undefined;
}

export const enabledProviders = async (db: D1Database) => {
  const clients = await oauthClients(db);
  return PROVIDERS.filter((p) => clients[p]);
};

const ENDPOINTS: Record<Provider, { authorize: string; token: string; user: string; params: Record<string, string> }> = {
  github: {
    authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user', params: { allow_signup: 'false' },
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    user: 'https://openidconnect.googleapis.com/v1/userinfo', params: { scope: 'openid email profile', prompt: 'select_account' },
  },
};

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const callbackUrl = (url: URL, provider: Provider) => `${url.origin}${COOKIE_PATH}/${provider}/callback`;
const cookie = (value: string, url: URL, maxAge: number) =>
  `${COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;
const notFound = () => new Response('404 Not Found', { status: 404 });

/** `panel` must be the panel's hidden address, so this route never confirms that a panel exists. */
export async function startOAuth(db: D1Database, request: Request, provider: Provider, adminPath: string): Promise<Response> {
  const url = new URL(request.url);
  const client = (await oauthClients(db))[provider];
  if (!client || url.searchParams.get('panel') !== adminPath) return notFound();
  const state = random();
  const verifier = random();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const { authorize, params } = ENDPOINTS[provider];
  const query = new URLSearchParams({
    ...params, client_id: client.clientId, redirect_uri: callbackUrl(url, provider), response_type: 'code',
    state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  return new Response(null, { status: 302, headers: {
    Location: `${authorize}?${query}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Set-Cookie': cookie([provider, state, verifier, encodeURIComponent(adminPath)].join('.'), url, 600),
  } });
}

async function identify(provider: Provider, client: Client, code: string, verifier: string, redirectUri: string): Promise<Identity> {
  const { token, user } = ENDPOINTS[provider];
  const granted = await fetch(token, {
    method: 'POST', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: client.clientId, client_secret: client.clientSecret,
      redirect_uri: redirectUri, code_verifier: verifier,
    }),
  });
  const { access_token, error } = await granted.json() as { access_token?: string; error?: string };
  if (!granted.ok || !access_token) throw new Error(`${provider} refused the code: ${error ?? granted.status}`);
  const answer = await fetch(user, {
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${access_token}`, Accept: 'application/json', 'User-Agent': 'MonitorFlare' },
  });
  if (!answer.ok) throw new Error(`${provider} user request failed: ${answer.status}`);
  const u = await answer.json() as Record<string, unknown>;
  if (provider === 'github') {
    if (typeof u.id !== 'number' || typeof u.login !== 'string') throw new Error('Unexpected GitHub answer');
    return { subject: String(u.id), login: u.login, name: String(u.name || u.login) };
  }
  if (typeof u.sub !== 'string' || typeof u.email !== 'string' || u.email_verified !== true) throw new Error('Google email is not verified');
  return { subject: u.sub, login: u.email, name: String(u.name || u.email) };
}

export async function finishOAuth(db: D1Database, request: Request, provider: Provider, adminPath: string, auth: AuthService): Promise<Response> {
  const url = new URL(request.url);
  const saved = request.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1].split('.') ?? [];
  const [startedWith, state, verifier, ...panel] = saved;
  if (startedWith !== provider || !state || decodeURIComponent(panel.join('.')) !== adminPath) return notFound();

  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  headers.append('Set-Cookie', cookie('', url, 0));
  const back = (reason: 'failed' | 'denied') => {
    headers.set('Location', `${adminPath}/login?oauth=${reason}`);
    return new Response(null, { status: 302, headers });
  };

  const client = (await oauthClients(db))[provider];
  const code = url.searchParams.get('code');
  if (!client || !code || url.searchParams.get('state') !== state) return back('failed');
  let user: Identity;
  try {
    user = await identify(provider, client, code, verifier, callbackUrl(url, provider));
  } catch (err) {
    console.error('[Auth] OAuth sign-in failed:', err instanceof Error ? err.message : err);
    return back('failed');
  }
  const account = await claimAccount(db, provider, user);
  if (!account) return back('denied');

  headers.append('Set-Cookie', `auth=${await auth.createAccountToken(account.id)}; Path=/; Max-Age=86400; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  // A page rather than a redirect: browsers leave a Strict cookie out of a redirect that began on another site.
  return new Response(`<!doctype html><meta charset="utf-8"><title>…</title><meta http-equiv="refresh" content="0;url=${adminPath.replace(/[&"<>]/g, encodeURIComponent)}">`, { headers });
}
