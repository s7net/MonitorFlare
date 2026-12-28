/** The tables of a backup and their primary keys. The history is what fills the charts: the last 30 days, and by far the largest part. */
export const BACKUP_TABLES = {
  settings: { key: ['key'], page: 200, history: false },
  services: { key: ['id'], page: 500, history: false },
  notifications: { key: ['id'], page: 500, history: false },
  incidents: { key: ['id'], page: 500, history: false },
  incident_updates: { key: ['incident_id', 'created_at', 'id'], page: 1000, history: false },
  incident_services: { key: ['incident_id', 'service_id'], page: 2000, history: false },
  push_subscribers: { key: ['endpoint'], page: 1000, history: false },
  nodes: { key: ['id'], page: 100, history: false },
  check_slots: { key: ['service_id', 'slot'], page: 5000, history: true },
  check_failures: { key: ['service_id', 'timestamp', 'id'], page: 3000, history: true },
  node_long: { key: ['node_id', 'hour'], page: 200, history: true },
  node_hours: { key: ['node_id', 'hour'], page: 100, history: true },
} as const;
export type BackupTable = keyof typeof BACKUP_TABLES;

export interface TableRows { columns: string[]; rows: unknown[][] }
/** A large backup is several files with the same `exportedAt`; each can be restored by itself, and `last` is on the final one. */
export interface BackupFile { version: string; exportedAt: string; history: boolean; part?: number; last?: boolean; tables: Partial<Record<BackupTable, TableRows>> }
/** Where the next file of a backup goes on from. */
export interface BackupCursor { at: string; part: number; table: BackupTable; after?: unknown[] }
export const BACKUP_VERSION = '4.0.0';

/** The shortest and longest time between two automatic backups, in minutes. */
export const BACKUP_MINUTES = { min: 30, max: 90 * 1440 };
/** The interval is stored in days; whole minutes within the limits, and a day when it is not a number. */
export const cleanBackupDays = (days: unknown): number => {
  const minutes = Math.round(Number(days) * 1440);
  return days && !isNaN(minutes) ? Math.min(BACKUP_MINUTES.max, Math.max(BACKUP_MINUTES.min, minutes)) / 1440 : 1;
};
