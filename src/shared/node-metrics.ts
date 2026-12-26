/** The published version of the program that servers run: github.com/s7net/monitorflare-node */
export const NODE_VERSION = '0.6.0';

/** Seconds between two readings on an open page. Before 0.5 the program sends every 5 at most. */
export const LIVE_SECONDS = [1, 2, 5, 10, 15, 30, 60];

/**
 * One minute of a server, in the order monitorflare-node sends it (COLUMNS in its src/state.rs).
 * Traffic is in bytes per second, `errors` and `killed` count that minute, `latency` is in milliseconds, and PERCENT names the percentages.
 * Version 0.1 sends only the first 22, so new ones go to the end.
 */
export const COLUMNS = ['minute', 'cpu', 'peak', 'user', 'system', 'wait', 'steal', 'mem', 'cache', 'swap', 'load1', 'load5', 'load15',
  'received', 'sent', 'errors', 'read', 'written', 'busy', 'disk', 'connections', 'processes',
  'packetsIn', 'packetsOut', 'reads', 'writes', 'latency', 'switches', 'interrupts', 'forks', 'swapIn', 'swapOut', 'faults', 'killed',
  'opened', 'retransmits', 'waiting', 'udp', 'running', 'blocked', 'threads', 'files', 'slab', 'shared', 'dirty', 'committed',
  'cpuPressure', 'memoryPressure', 'diskPressure', 'temperature', 'speed'] as const;
export const FIRST_COLUMNS = 22;
export type Column = (typeof COLUMNS)[number];
export const COL = Object.fromEntries(COLUMNS.map((name, i) => [name, i])) as Record<Column, number>;
const PERCENT = new Set<number>((['cpu', 'peak', 'user', 'system', 'wait', 'steal', 'mem', 'cache', 'swap', 'busy', 'disk', 'slab', 'shared', 'cpuPressure', 'memoryPressure', 'diskPressure'] as const).map((c) => COL[c]));
export const isPercent = (i: number) => PERCENT.has(i);
export type Point = number[];

/** One point for a stretch of minutes: the averages, and the highest where a short peak matters. */
export function average(minute: number, points: Point[]): Point {
  const length = Math.max(...points.map((p) => p.length));
  return [minute, ...Array.from({ length: length - 1 }, (_, n) => {
    const values = points.filter((p) => p.length > n + 1).map((p) => p[n + 1]);
    return n + 1 === COL.peak || n + 1 === COL.killed ? Math.max(...values) : Math.round(values.reduce((a, b) => a + b, 0) / values.length * 100) / 100;
  })];
}

/** What has a limit that alerts. */
export const METRICS = ['cpu', 'mem', 'disk'] as const;
export type Metric = (typeof METRICS)[number];

export interface NodeInfo {
  v: string; host: string; os: string; kernel: string; cpu: string; arch: string;
  cores: number; up: number; mem: number; swap: number;
  disks: [mount: string, total: number, used: number, inodes: number, kind: string][];
  /** Percent of each core in the last minute. */
  busy: number[];
  /** The busiest and largest programs: name, how many, percent of the whole CPU, bytes, threads. */
  top: [name: string, count: number, cpu: number, memory: number, threads: number][];
  /** The busiest and largest systemd services and containers. */
  units: [name: string, cpu: number, memory: number][];
  io: [name: string, read: number, written: number, reads: number, writes: number, latency: number, busy: number][];
  /** `speed` in megabits, 0 when unknown; the totals are since the server started. */
  cards: [name: string, up: number, speed: number, received: number, sent: number, packetsIn: number, packetsOut: number, errors: number, totalIn: number, totalOut: number][];
  /** `open`: 1 when other machines can reach it, if no firewall is in the way. */
  ports: [port: number, open: number][];
  /** An installed update waits for a restart. */
  restart: boolean;
  /** Minutes the server's clock is behind ours. */
  skew: number;
}
