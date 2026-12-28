import { api } from '../api';
import { BACKUP_TABLES, BACKUP_VERSION, type BackupFile, type BackupTable, type TableRows } from '../../../src/shared/backup';

/** Everything the installation keeps, read table by table; one request for all of it is too much for the free plan. */
export async function downloadBackup(onStep: (percent: number) => void): Promise<void> {
  const names = Object.keys(BACKUP_TABLES) as BackupTable[];
  const tables: BackupFile['tables'] = {};
  for (const [i, name] of names.entries()) {
    onStep(Math.round((i / names.length) * 100));
    const all: TableRows = { columns: [], rows: [] };
    let after: unknown[] | null = null;
    do {
      const page: TableRows & { next: unknown[] | null } = await api(`/api/admin/backup?table=${name}${after ? `&after=${encodeURIComponent(JSON.stringify(after))}` : ''}`);
      all.columns = page.columns;
      for (const row of page.rows) all.rows.push(row);
      after = page.next;
    } while (after);
    tables[name] = all;
  }
  const file: BackupFile = { version: BACKUP_VERSION, exportedAt: new Date().toISOString(), history: true, tables };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  link.download = `monitorflare-backup-${file.exportedAt.slice(0, 16).replace(':', '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const PART = 400_000;

/** Sends a backup back in parts, what matters most first and the history last. */
export async function restoreBackup(data: any, onStep: (percent: number) => void): Promise<void> {
  if (!data?.tables) return void await api('/api/admin/restore', { method: 'POST', json: data });
  const parts: { name: BackupTable; columns: string[]; rows: unknown[][] }[] = [];
  for (const name of Object.keys(BACKUP_TABLES) as BackupTable[]) {
    const table: TableRows | undefined = data.tables[name];
    let size = PART;
    for (const row of table?.rows ?? []) {
      const length = JSON.stringify(row).length;
      if (size + length > PART) { parts.push({ name, columns: table!.columns, rows: [] }); size = 0; }
      parts[parts.length - 1].rows.push(row);
      size += length;
    }
  }
  if (!parts.length) throw new Error('Invalid backup file structure');
  for (const [i, { name, columns, rows }] of parts.entries()) {
    onStep(Math.round((i / parts.length) * 100));
    await api('/api/admin/restore', { method: 'POST', json: { tables: { [name]: { columns, rows } } } });
  }
}

/** What the person is about to restore, in numbers. Works for files from before version 4 too. */
export function describeBackup(data: any) {
  if (!data || typeof data !== 'object' || (!data.tables && !data.services && !data.settings)) return undefined;
  const count = (name: BackupTable): number => data.tables?.[name]?.rows?.length ?? (Array.isArray(data[name]) ? data[name].length : 0);
  return { at: data.exportedAt as string | undefined, old: !data.tables, history: !!data.history, services: count('services'), notifications: count('notifications'), incidents: count('incidents'), nodes: count('nodes') };
}
