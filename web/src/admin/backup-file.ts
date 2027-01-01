import { api } from '../api';
import { BACKUP_TABLES, BACKUP_VERSION, type BackupTable, type TableRows } from '../../../src/shared/backup';

/** Everything the installation keeps, read table by table; one request for all of it is too much for the free plan. */
export async function downloadBackup(onStep: (percent: number) => void): Promise<void> {
  const names = Object.keys(BACKUP_TABLES) as BackupTable[];
  // The same shape as the files in Telegram, a page of rows on each line, so the bot can restore this one too.
  const tables: string[] = [];
  for (const [i, name] of names.entries()) {
    onStep(Math.round((i / names.length) * 100));
    let columns: string[] = [];
    const pages: string[] = [];
    let after: unknown[] | null = null;
    do {
      const page: TableRows & { next: unknown[] | null } = await api(`/api/admin/backup?table=${name}${after ? `&after=${encodeURIComponent(JSON.stringify(after))}` : ''}`);
      columns = page.columns;
      if (page.rows.length) pages.push(JSON.stringify(page.rows).slice(1, -1));
      after = page.next;
    } while (after);
    tables.push(`"${name}":{"columns":${JSON.stringify(columns)},"rows":[${pages.join(',\n')}]}`);
  }
  const exportedAt = new Date().toISOString();
  const file = `{"version":"${BACKUP_VERSION}","exportedAt":"${exportedAt}","history":true,"tables":{\n${tables.join(',\n')}\n}}`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
  link.download = `monitorflare-backup-${exportedAt.slice(0, 16).replace(':', '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const PART = 400_000;

/** Sends the current state to the backup chat, one file for each request. */
export async function sendBackup(form: { botToken?: string; chatId?: string }): Promise<void> {
  let next: unknown = null;
  do ({ next } = await api<{ next: unknown }>('/api/admin/backup/telegram', { method: 'POST', json: { ...form, next } }));
  while (next);
}

/** Sends the files of a backup back in parts, what matters most first and the history last. */
export async function restoreBackup(files: any[], onStep: (percent: number) => void): Promise<void> {
  if (!files[0]?.tables) return void await api('/api/admin/restore', { method: 'POST', json: files[0] });
  const parts: { name: BackupTable; columns: string[]; rows: unknown[][] }[] = [];
  for (const name of Object.keys(BACKUP_TABLES) as BackupTable[]) for (const { tables } of files) {
    const table: TableRows | undefined = tables[name];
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

/** What the person is about to restore, in numbers. Works for a file from before version 4 too. */
export function describeBackup(files: any[]) {
  if (!files.length || files.some((f) => !f || typeof f !== 'object' || (!f.tables && !f.services && !f.settings))) throw new Error('Invalid backup file structure');
  const [{ exportedAt }] = files;
  if (files.length > 1 && files.some((f) => !f.tables || f.exportedAt !== exportedAt)) throw new Error('Choose the files of one backup.');
  const count = (name: BackupTable): number => files.reduce((sum, f) => sum + (f.tables?.[name]?.rows?.length ?? (Array.isArray(f[name]) ? f[name].length : 0)), 0);
  // A backup of one file has no part number, or is part 1 and the last.
  const numbers = files.map((f): number => f.part ?? 1);
  const last = files.find((f) => f.last !== false);
  const end: number = last ? last.part ?? 1 : Math.max(...numbers);
  return {
    at: exportedAt as string | undefined, old: !files[0].tables, history: files.some((f) => f.history),
    /** Parts that are not here, and whether there are more after the last one that is. */
    lack: Array.from({ length: end }, (_, i) => i + 1).filter((n) => !numbers.includes(n)), more: !last,
    services: count('services'), notifications: count('notifications'), incidents: count('incidents'), nodes: count('nodes'),
  };
}
