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
export interface BackupFile { version: string; exportedAt: string; history: boolean; tables: Partial<Record<BackupTable, TableRows>> }
export const BACKUP_VERSION = '4.0.0';
