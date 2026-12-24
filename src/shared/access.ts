// Access levels, shared by the server, which enforces them, and the panel, which only hides what is closed.

/** 'custom' has its own level for every section; the others are ready-made sets of the same levels. */
export type Role = 'viewer' | 'editor' | 'admin' | 'custom' | 'owner';

/** The sections that can be given to an account. Accounts, backup, updates and the panel's address are the owner's alone. */
export const AREAS = ['services', 'groups', 'incidents', 'maintenance', 'notifications', 'templates', 'appearance'] as const;
export type Area = (typeof AREAS)[number];
/** 0 closed, 1 only looking, 2 changing too. */
export type Level = 0 | 1 | 2;
export type Access = Record<Area, Level>;

export const PRESETS: Record<'viewer' | 'editor' | 'admin', Access> = {
  viewer: { services: 1, groups: 1, incidents: 1, maintenance: 1, notifications: 0, templates: 0, appearance: 0 },
  editor: { services: 2, groups: 2, incidents: 2, maintenance: 2, notifications: 0, templates: 0, appearance: 0 },
  admin: { services: 2, groups: 2, incidents: 2, maintenance: 2, notifications: 2, templates: 2, appearance: 2 },
};

/** Anything unknown, such as a section added after the account was made, is closed. */
export function levelOf(who: { role: Role; access?: Partial<Access> } | null | undefined, area: Area): Level {
  if (!who) return 0;
  if (who.role === 'owner') return 2;
  return (who.role === 'custom' ? who.access : PRESETS[who.role])?.[area] ?? 0;
}

/** A complete set from what was sent, or undefined when it is not valid or opens nothing. */
export function cleanAccess(value: unknown): Access | undefined {
  const sent = (value ?? {}) as Record<string, unknown>;
  const access = Object.fromEntries(AREAS.map((area) => [area, sent[area] ?? 0])) as Access;
  const levels: unknown[] = Object.values(access);
  return levels.every((l) => l === 0 || l === 1 || l === 2) && levels.some(Boolean) ? access : undefined;
}
