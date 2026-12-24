/**
 * Browser push notifications (Web Push) without a dependency: VAPID (RFC 8292) for
 * the sender identity and aes128gcm (RFC 8188 / RFC 8291) for the encrypted payload.
 */

export interface PushSubscriptionConfig {
  endpoint: string;
  p256dh: string;
  auth: string;
  label?: string;
}

interface VapidKeys {
  publicKey: string; // uncompressed P-256 point, base64url
  privateJwk: JsonWebKey;
}

const enc = new TextEncoder();

export const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const fromB64url = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=')), c => c.charCodeAt(0));

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

type Bytes = Uint8Array<ArrayBuffer>;

async function hmac(key: Bytes, data: Bytes) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

let cachedKeys: VapidKeys | undefined;

/** The instance's VAPID key pair, created once and kept in the settings table. */
export async function vapidKeys(db: D1Database): Promise<VapidKeys> {
  if (cachedKeys) return cachedKeys;
  cachedKeys = await loadKeys(db);
  return cachedKeys;
}

async function loadKeys(db: D1Database): Promise<VapidKeys> {
  const read = async () => {
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'vapid_keys'").first<{ value: string }>();
    return row ? JSON.parse(row.value) as VapidKeys : null;
  };
  const existing = await read();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const keys: VapidKeys = {
    publicKey: b64url(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) as JsonWebKey,
  };
  // Two first requests at once: the later insert is ignored and both read the winner.
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid_keys', ?)").bind(JSON.stringify(keys)).run();
  return (await read())!;
}

async function vapidHeader(endpoint: string, keys: VapidKeys, subject: string) {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** Encrypts `payload` for one subscription as a single aes128gcm record. */
export async function encryptPayload(sub: PushSubscriptionConfig, payload: string) {
  const uaPublic = fromB64url(sub.p256dh);
  const authSecret = fromB64url(sub.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, local.privateKey, 256));

  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(enc.encode(payload), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, body);
}

export const WebPushProvider = {
  /** Sends one notification. Returns 'gone' when the browser dropped the subscription. */
  async send(db: D1Database, sub: PushSubscriptionConfig, message: PushMessage, subject: string) {
    const keys = await vapidKeys(db);
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(sub.endpoint, keys, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body: await encryptPayload(sub, pushPayload(message)),
    });
    if (res.status === 404 || res.status === 410) return 'gone' as const;
    if (!res.ok) throw new Error(`Push service answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return 'sent' as const;
  },
};

/** VAPID needs a contact; an https base URL works, otherwise a placeholder mailbox. */
export const vapidSubject = (baseUrl: string) => /^https:\/\//.test(baseUrl) ? baseUrl : 'mailto:alerts@monitorflare.invalid';

// Push services browsers use; visitors can only register endpoints on these hosts.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
export const isPushEndpoint = (endpoint: string) => {
  try { const u = new URL(endpoint); return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname); } catch { return false; }
};

// shortcut: one Worker invocation may make 50 subrequests on the free plan, so an announcement
// reaches the newest 40 visitor browsers; fan out through a Queue if more ever subscribe.
const VISITOR_BATCH = 40;

/** Sends an announcement to subscribed visitors and forgets browsers that unsubscribed. */
export async function notifyVisitors(db: D1Database, baseUrl: string, message: PushMessage) {
  const { results } = await db.prepare('SELECT endpoint, p256dh, auth FROM push_subscribers ORDER BY created_at DESC LIMIT ?')
    .bind(VISITOR_BATCH).all<PushSubscriptionConfig>();
  const gone: string[] = [];
  await Promise.allSettled(results.map(async (sub) => {
    if (await WebPushProvider.send(db, sub, message, vapidSubject(baseUrl)) === 'gone') gone.push(sub.endpoint);
  }));
  if (gone.length) await db.batch(gone.map((e) => db.prepare('DELETE FROM push_subscribers WHERE endpoint = ?').bind(e)));
  return results.length;
}

export interface PushMessage { title: string; body: string; url?: string; urgent?: boolean; icon?: string }

interface Brand { brandName?: string; brandNameFa?: string; faviconUrl?: string; brandLogoUrl?: string }
/** Notifications go out under the instance's own name and icon, not MonitorFlare's. */
export const brandOf = (s?: Brand) => s?.brandNameFa?.trim() || s?.brandName?.trim() || 'MonitorFlare';
export const iconOf = (s?: Brand) => {
  const icon = s?.faviconUrl?.trim() || s?.brandLogoUrl?.trim();
  // An uploaded image is far larger than a push may be, so the browser fetches it from this address instead.
  return icon?.startsWith('data:') ? '/favicon.ico' : icon || undefined;
};

/** Push services refuse more than 4096 bytes, and encryption adds 103. A long text is cut; the rest is on the page. */
const MAX_PAYLOAD = 3900;
export function pushPayload(message: PushMessage): string {
  const size = (m: PushMessage) => enc.encode(JSON.stringify(m)).length;
  if (size(message) <= MAX_PAYLOAD) return JSON.stringify(message);
  const fitted = { ...message, icon: undefined, title: message.title.slice(0, 200) };
  while (fitted.body.length > 9 && size(fitted) > MAX_PAYLOAD) fitted.body = Array.from(fitted.body).slice(0, Math.floor(fitted.body.length * 0.9) - 1).join('') + '…';
  return JSON.stringify(fitted);
}
