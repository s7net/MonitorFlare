interface Down { checkType?: string; lastCheckedAt?: Date | string | number | null; heartbeatInterval?: number | null; createdAt: Date | string | number }

/**
 * When a down service went down. The cron saves a service row only when its state changes, so
 * last_checked_at is that moment; for a heartbeat it is the last ping, and it is down once overdue.
 */
export function downSince(s: Down): number {
  const at = +new Date(s.lastCheckedAt ?? s.createdAt);
  return s.checkType === 'heartbeat' ? at + (s.heartbeatInterval || 300) * 1000 : at;
}

/** True once per `every` minutes, for a value that grows by `step` minutes per check. */
export const crossed = (minutes: number, step: number, every: number) =>
  minutes >= every && Math.floor(minutes / every) > Math.floor((minutes - step) / every);
