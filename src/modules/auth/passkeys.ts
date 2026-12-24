import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { ResponseHelper } from '@/shared/response';
import { TOTP } from '@/shared/totp';
import type { SystemSettings } from '@/shared/types';

interface Passkey {
  id: string;
  name: string;
  rpID: string;
  publicKey: string;
  counter: number;
  createdAt: string;
}

interface Pending {
  /** 'login' waits for the authenticator code after the password. */
  kind: 'login' | 'passkey' | 'register';
  origin: string;
  username: string;
  challenge?: string;
  name?: string;
  expires: number;
}

const ttl = 5 * 60_000;
const prefix = 'passkey:';
const fail = ResponseHelper.error;

async function list(db: D1Database) {
  const { results } = await db.prepare("SELECT value FROM settings WHERE key GLOB 'passkey:*' ORDER BY key").all<{ value: string }>();
  return results.map(r => JSON.parse(r.value) as Passkey);
}

export async function listPasskeys(db: D1Database) {
  return (await list(db)).map(({ id, name, rpID, createdAt }) => ({ id, name, rpID, createdAt }));
}

// D1 makes pending requests available across Worker isolates. A proof can only be used once.
async function issue(db: D1Database, data: Omit<Pending, 'expires'>) {
  const token = crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM settings WHERE key GLOB 'second-step:*' AND json_extract(value, '$.expires') <= ?").bind(Date.now()),
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('second-step:' + token, JSON.stringify({ ...data, expires: Date.now() + ttl })),
  ]);
  return token;
}

async function consume(db: D1Database, token: string, kind: Pending['kind'], url: URL, username: string) {
  if (typeof token !== 'string' || token.length !== 36) return;
  const row = await db.prepare('DELETE FROM settings WHERE key = ? RETURNING value').bind('second-step:' + token).first<{ value: string }>();
  if (!row) return;
  const pending: Pending = JSON.parse(row.value);
  if (pending.kind === kind && pending.origin === url.origin && pending.username === username && pending.expires > Date.now()) return pending;
}

export async function beginRegistration(db: D1Database, url: URL, username: string, name: string) {
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') return fail('Passkeys require HTTPS.', 400);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 64) return fail('Enter a passkey name.', 400);
  const keys = await list(db);
  const options = await generateRegistrationOptions({
    rpID: url.hostname, rpName: 'MonitorFlare', userName: username,
    userID: isoBase64URL.toBuffer(isoBase64URL.fromUTF8String('monitorflare-admin')),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: keys.filter(k => k.rpID === url.hostname).map(({ id }) => ({ id })),
  });
  const token = await issue(db, { kind: 'register', origin: url.origin, username, challenge: options.challenge, name: name.trim() });
  return { token, options };
}

export async function finishRegistration(db: D1Database, url: URL, username: string, token: string, response: RegistrationResponseJSON) {
  const pending = await consume(db, token, 'register', url, username);
  if (!pending?.challenge || !pending.name) return fail('Registration expired. Try again.', 400);
  const result = await verifyRegistrationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: url.origin,
    expectedRPID: url.hostname, requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return fail('Could not verify this passkey.', 400);
  const { id, publicKey, counter } = result.registrationInfo.credential;
  const key: Passkey = {
    id, name: pending.name, rpID: url.hostname, publicKey: isoBase64URL.fromBuffer(publicKey),
    counter, createdAt: new Date().toISOString(),
  };
  const write = await db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').bind(prefix + id, JSON.stringify(key)).run();
  if (!write.meta.changes) return fail('This passkey is already registered.', 409);
  return { success: true };
}

export async function removePasskey(db: D1Database, id: string) {
  const result = await db.prepare('DELETE FROM settings WHERE key = ?').bind(prefix + id).run();
  return result.meta.changes ? { success: true } : fail('Passkey not found.', 404);
}

/** After the right password: asks for the authenticator code when it is on. */
export async function beginSecondStep(db: D1Database, url: URL, username: string, settings: SystemSettings) {
  if (!settings.totpEnabled) return null;
  return { success: true, requires2FA: true, preAuthToken: await issue(db, { kind: 'login', origin: url.origin, username }) };
}

export async function verifySecondStep(db: D1Database, url: URL, username: string, settings: SystemSettings, data: { preAuthToken: string; code?: string }) {
  const pending = await consume(db, data.preAuthToken, 'login', url, username);
  if (!pending || !settings.totpEnabled || !settings.totpSecret || typeof data.code !== 'string' || !/^\d{6}$/.test(data.code)) return false;
  return TOTP.verifyTOTP(settings.totpSecret, data.code);
}

/** Passkeys only work on the domain they were made on. */
export const hasPasskey = async (db: D1Database, url: URL) => (await list(db)).some((k) => k.rpID === url.hostname);

/**
 * Signing in with a passkey alone. The device checks a fingerprint, face or PIN itself (`userVerification`), so it
 * stands for both steps. Anyone can ask for these options, so they do not name the registered keys.
 */
export async function beginPasskeyLogin(db: D1Database, url: URL, username: string) {
  const options = await generateAuthenticationOptions({ rpID: url.hostname, userVerification: 'required' });
  return { token: await issue(db, { kind: 'passkey', origin: url.origin, username, challenge: options.challenge }), options };
}

export async function verifyPasskeyLogin(db: D1Database, url: URL, username: string, data: { token: string; response?: AuthenticationResponseJSON }) {
  const { token, response } = data;
  const pending = await consume(db, token, 'passkey', url, username);
  if (!pending?.challenge || typeof response?.id !== 'string') return false;
  const key = (await list(db)).find(k => k.id === response.id && k.rpID === url.hostname);
  if (!key) return false;
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge: pending.challenge, expectedOrigin: url.origin, expectedRPID: key.rpID,
    credential: { id: key.id, publicKey: isoBase64URL.toBuffer(key.publicKey), counter: key.counter },
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return false;
  const updated = { ...key, counter: result.authenticationInfo.newCounter };
  const write = await db.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?')
    .bind(JSON.stringify(updated), prefix + key.id, JSON.stringify(key)).run();
  return Boolean(write.meta.changes);
}
