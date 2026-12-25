/**
 * One minute of a server, in the order monitorflare-node sends it (COLUMNS in its src/state.rs).
 * Speeds are in bytes per second, `errors` are packets in that minute, and the rest up to `swap` and `busy`, `disk` are percent.
 */
export const COLUMNS = ['minute', 'cpu', 'peak', 'user', 'system', 'wait', 'steal', 'mem', 'cache', 'swap', 'load1', 'load5', 'load15',
  'received', 'sent', 'errors', 'read', 'written', 'busy', 'disk', 'connections', 'processes'] as const;
export type Column = (typeof COLUMNS)[number];
export const COL = Object.fromEntries(COLUMNS.map((name, i) => [name, i])) as Record<Column, number>;
export const isPercent = (i: number) => (i >= COL.cpu && i <= COL.swap) || i === COL.busy || i === COL.disk;
export type Point = number[];

/** What has a limit that alerts. */
export const METRICS = ['cpu', 'mem', 'disk'] as const;
export type Metric = (typeof METRICS)[number];

export interface NodeInfo {
  v: string; host: string; os: string; kernel: string; cpu: string; arch: string;
  cores: number; up: number; mem: number; swap: number;
  disks: [mount: string, total: number, used: number, inodes: number][];
  /** Percent of each core in the last minute. */
  busy: number[];
  /** The busiest and largest programs: name, how many, percent of the whole CPU, bytes. */
  top: [name: string, count: number, cpu: number, memory: number][];
  /** Minutes the server's clock is behind ours. */
  skew: number;
}
