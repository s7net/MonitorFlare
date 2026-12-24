import { cleanAccess, type Access, type Role } from '@/shared/access';
import { hashPassword } from './password';
import { getSetting, setSetting } from '@/shared/kv';

// Accounts live in the settings table, one row each, because in-app updates never run migrations.
const PREFIX = 'admin-account:';
const LINK_LIFETIME = 60 * 60_000;

/** The owner signs in with the installation's own password; accounts get one of these. */
export type AccountRole = Exclude<Role, 'owner'>;
const ACCOUNT_ROLES: AccountRole[] = ['viewer', 'editor', 'admin', 'custom'];

/** The level as it is stored, or an error message. */
export function cleanLevel(input: { role?: unknown; access?: unknown }): { role: AccountRole; access?: Access } | { error: string } {
  const role = input.role as AccountRole;
  if (!ACCOUNT_ROLES.includes(role)) return { error: 'Choose an access level.' };
  if (role !== 'custom') return { role };
  const access = cleanAccess(input.access);
  return access ? { role, access } : { error: 'Open at least one section for this account.' };
}

export interface Account {
  id: string;
  /** Lower case. */
  username: string;
  role: AccountRole;
  /** The level of each section, for 'custom'. */
  access?: Access;
  /** Missing until the person opens their link and chooses a password. */
  passwordHash?: string;
  /** In seconds. Sessions from before it are refused, so a new password signs out the old ones. */
  passwordSetAt?: number;
  /** The open link for choosing a password; only a hash of its token is kept. */
  link?: { hash: string; expiresAt: number };
  lastLoginAt?: string;
  createdAt: string;
}

export async function getAccount(db: D1Database, id: string): Promise<Account | undefined> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(PREFIX + id).first<{ value: string }>();
  const account = row ? JSON.parse(row.value) as Account : undefined;
  return account?.username ? account : undefined;
}

export async function listAccounts(db: D1Database): Promise<Account[]> {
  const { results } = await db.prepare("SELECT value FROM settings WHERE key GLOB 'admin-account:*'").all<{ value: string }>();
  return results.map((r) => JSON.parse(r.value) as Account).filter((a) => a.username).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function findAccount(db: D1Database, username: string): Promise<Account | undefined> {
  return (await listAccounts(db)).find((a) => a.username === username.trim().toLowerCase());
}

/** One earlier release signed accounts in with OAuth; this removes what it stored, its client secret included. */
export async function removeOAuthLeftovers(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = 'oauth-clients' OR (key GLOB 'admin-account:*' AND json_extract(value, '$.provider') IS NOT NULL)").run();
}

const USERNAME = /^[a-z\d][a-z\d._-]{2,31}$/;
export const USERNAME_HELP = 'Use 3 to 32 English letters, digits, dots, dashes or underscores for the username.';

/** The name as it is stored, or undefined when it is not allowed. */
export function cleanUsername(value: unknown): string | undefined {
  const username = String(value ?? '').trim().toLowerCase();
  return USERNAME.test(username) ? username : undefined;
}

/** Returns the new account's id, or an error message. */
export async function addAccount(db: D1Database, owner: string, input: { username?: unknown; role?: unknown; access?: unknown }): Promise<{ id: string } | { error: string }> {
  const username = cleanUsername(input.username);
  const level = cleanLevel(input);
  if ('error' in level) return level;
  if (!username) return { error: USERNAME_HELP };
  if (username === owner.toLowerCase() || await findAccount(db, username)) return { error: 'This username is already taken.' };
  const account: Account = { id: crypto.randomUUID(), username, ...level, createdAt: new Date().toISOString() };
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind(PREFIX + account.id, JSON.stringify(account)).run();
  return { id: account.id };
}

/** Changes only an account that still exists, so nothing brings back a removed one. */
async function patch(db: D1Database, id: string, fields: object): Promise<boolean> {
  const result = await db.prepare('UPDATE settings SET value = json_patch(value, ?) WHERE key = ?').bind(JSON.stringify(fields), PREFIX + id).run();
  return result.meta.changes > 0;
}

export const setAccountRole = (db: D1Database, id: string, level: { role: AccountRole; access?: Access }) => patch(db, id, level);
export const recordLogin = (db: D1Database, id: string) => patch(db, id, { lastLoginAt: new Date().toISOString() });

export async function removeAccount(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM settings WHERE key IN (?, ?)').bind(PREFIX + id, AVATAR + id).run();
}

// Pictures have rows of their own, so reading an account or the settings does not carry them along.
const AVATAR = 'avatar:';
/** Whose picture: an account's id, or this for the owner. */
export const OWNER = 'owner';

/** A small picture as a data URL. The browser sends it at 192 pixels, about 10 KB. */
export const isAvatar = (v: unknown): v is string => typeof v === 'string' && v.length <= 60_000 && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(v);

export const getAvatar = (db: D1Database, id: string) => getSetting(db, AVATAR + id);

export async function listAvatars(db: D1Database): Promise<Map<string, string>> {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key GLOB 'avatar:*'").all<{ key: string; value: string }>();
  return new Map(results.map((r) => [r.key.slice(AVATAR.length), r.value]));
}

export async function saveAvatar(db: D1Database, id: string, image?: string): Promise<void> {
  if (image) await setSetting(db, AVATAR + id, image);
  else await db.prepare('DELETE FROM settings WHERE key = ?').bind(AVATAR + id).run();
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));

/** A new link replaces the one before it. The returned code is shown once and not stored. */
export async function createLink(db: D1Database, id: string): Promise<string | undefined> {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const saved = await patch(db, id, { link: { hash: await digest(token), expiresAt: Date.now() + LINK_LIFETIME } });
  return saved ? `${id}.${token}` : undefined;
}

/** The account an unused, unexpired link belongs to. Looking does not use the link up. */
export async function openLink(db: D1Database, code: unknown): Promise<Account | undefined> {
  const [id, token] = String(code ?? '').split('.');
  if (!id || !token) return undefined;
  const account = await getAccount(db, id);
  return account?.link && account.link.expiresAt > Date.now() && account.link.hash === await digest(token) ? account : undefined;
}

const passwordFields = async (password: string) => ({ passwordHash: await hashPassword(password), passwordSetAt: Math.floor(Date.now() / 1000), link: null });

/** For someone signed in. An open link stops working too. */
export const changePassword = async (db: D1Database, id: string, password: string) => patch(db, id, await passwordFields(password));

/** Saves the password and uses the link up in one write, so of two people with the link only the first succeeds. */
export async function setPassword(db: D1Database, account: Account, password: string): Promise<boolean> {
  const result = await db.prepare("UPDATE settings SET value = json_patch(value, ?) WHERE key = ? AND json_extract(value, '$.link.hash') = ? AND json_extract(value, '$.link.expiresAt') > ?")
    .bind(JSON.stringify(await passwordFields(password)), PREFIX + account.id, account.link!.hash, Date.now()).run();
  return result.meta.changes > 0;
}
