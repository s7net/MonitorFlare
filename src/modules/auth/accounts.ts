import type { Role } from './service';

// Accounts live in the settings table, one row each, because in-app updates never run migrations.
const PREFIX = 'admin-account:';

export const PROVIDERS = ['github', 'google'] as const;
export type Provider = typeof PROVIDERS[number];
export const isProvider = (v: unknown): v is Provider => PROVIDERS.includes(v as Provider);
/** The owner signs in with the password; accounts get one of these. */
export const ACCOUNT_ROLES = ['viewer', 'editor', 'admin'] as const;
export type AccountRole = Exclude<Role, 'owner'>;

export interface Account {
  id: string;
  provider: Provider;
  /** GitHub username or Google email, lower case. */
  login: string;
  role: AccountRole;
  /** The provider's permanent user id, stored at the first sign-in: usernames can change hands. */
  subject?: string;
  name?: string;
  lastLoginAt?: string;
  createdAt: string;
}

export async function getAccount(db: D1Database, id: string): Promise<Account | undefined> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(PREFIX + id).first<{ value: string }>();
  return row ? JSON.parse(row.value) as Account : undefined;
}

export async function listAccounts(db: D1Database): Promise<Account[]> {
  const { results } = await db.prepare("SELECT value FROM settings WHERE key GLOB 'admin-account:*'").all<{ value: string }>();
  return results.map((r) => JSON.parse(r.value) as Account).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const LOGIN: Record<Provider, RegExp> = { github: /^[a-z\d](?:[a-z\d-]{0,38})$/, google: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ };

/** Returns an error message, or nothing when the account was added. */
export async function addAccount(db: D1Database, input: { provider?: unknown; login?: unknown; role?: unknown }): Promise<string | undefined> {
  const { provider, role } = input;
  const login = String(input.login ?? '').trim().replace(/^@/, '').toLowerCase();
  if (!isProvider(provider)) return 'Choose GitHub or Google.';
  if (!isAccountRole(role)) return 'Choose an access level.';
  if (login.length > 254 || !LOGIN[provider].test(login)) return provider === 'github' ? 'Enter a GitHub username.' : 'Enter a Google email address.';
  if ((await listAccounts(db)).some((a) => a.provider === provider && a.login === login)) return 'This person is already in the list.';
  const account: Account = { id: crypto.randomUUID(), provider, login, role, createdAt: new Date().toISOString() };
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind(PREFIX + account.id, JSON.stringify(account)).run();
  return undefined;
}

export const isAccountRole = (v: unknown): v is AccountRole => ACCOUNT_ROLES.includes(v as AccountRole);

/** Changes only an account that still exists, so a sign-in cannot bring back a removed one. */
async function patch(db: D1Database, id: string, fields: Partial<Account>): Promise<boolean> {
  const result = await db.prepare('UPDATE settings SET value = json_patch(value, ?) WHERE key = ?').bind(JSON.stringify(fields), PREFIX + id).run();
  return result.meta.changes > 0;
}

export const setAccountRole = (db: D1Database, id: string, role: AccountRole) => patch(db, id, { role });

export async function removeAccount(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM settings WHERE key = ?').bind(PREFIX + id).run();
}

/** The account of someone the provider just identified, if the owner added them. */
export async function claimAccount(db: D1Database, provider: Provider, user: { subject: string; login: string; name: string }): Promise<Account | undefined> {
  const login = user.login.toLowerCase();
  const all = (await listAccounts(db)).filter((a) => a.provider === provider);
  const account = all.find((a) => a.subject === user.subject) ?? all.find((a) => !a.subject && a.login === login);
  if (!account) return undefined;
  const changed = await patch(db, account.id, { subject: user.subject, login, name: user.name.slice(0, 80), lastLoginAt: new Date().toISOString() });
  return changed ? account : undefined;
}
