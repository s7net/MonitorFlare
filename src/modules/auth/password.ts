// Stored as pbkdf2$<iterations>$<salt>$<hash>. The iterations are kept with each hash, so they can be
// raised later. shortcut: 20,000 fits the free plan's 10 ms of CPU; raise it if free CPU time grows.
const ITERATIONS = 20_000;
const LEGACY = /^[0-9a-f]{64}$/i;

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)));
}

/** The installer and older releases store this unsalted SHA-256. */
async function legacyHash(password: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`monitorflare:${password}`))));
}

/** Compares without stopping at the first difference. */
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return ['pbkdf2', ITERATIONS, hex(salt), await derive(password, salt, ITERATIONS)].join('$');
}

export async function matchesHash(password: string, stored: string): Promise<boolean> {
  const [kind, iterations, salt, hash] = stored.split('$');
  if (kind === 'pbkdf2') return Boolean(hash) && same(await derive(password, unhex(salt), Number(iterations)), hash);
  return same(await legacyHash(password), stored);
}

export const isLegacyHash = (stored: string) => LEGACY.test(stored);
