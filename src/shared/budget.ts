// A Worker run on the free plan may make 50 external requests. Checks, alerts, the SSL job and the
// update check share them, so checks get 40 and the rest is kept for the others.
export const CHECK_BUDGET = { free: 40, paid: 900 } as const;
export type WorkersPlan = keyof typeof CHECK_BUDGET;

export const GLOBALPING_POLLS = 5;
export const SSL_REQUESTS = 11;

/** External requests one check makes at most. */
export function checkCost(checkType: string): number {
  if (checkType === 'heartbeat' || checkType === 'node') return 0;
  return checkType === 'globalping' ? 1 + GLOBALPING_POLLS : 1;
}

/**
 * Splits services into rounds that each fit the budget; the cron runs one round per turn, so with
 * two rounds each service is checked every second turn. Heartbeats cost nothing and are in every round.
 */
export function planRounds<T extends { id: string; checkType?: string }>(services: T[], budget: number): T[][] {
  const free = services.filter((s) => !checkCost(s.checkType ?? 'http'));
  const costly = services.filter((s) => checkCost(s.checkType ?? 'http')).sort((a, b) => (a.id < b.id ? -1 : 1));
  const total = costly.reduce((n, s) => n + checkCost(s.checkType ?? 'http'), 0);
  // Even rounds instead of full ones, so no round is nearly empty while another is at the limit.
  for (let count = Math.max(1, Math.ceil(total / budget)); ; count++) {
    const rounds: T[][] = Array.from({ length: count }, () => []);
    const used = new Array(count).fill(0);
    // Largest first into the emptiest round.
    for (const s of [...costly].sort((a, b) => checkCost(b.checkType ?? 'http') - checkCost(a.checkType ?? 'http'))) {
      const i = used.indexOf(Math.min(...used));
      rounds[i].push(s);
      used[i] += checkCost(s.checkType ?? 'http');
    }
    if (Math.max(...used) <= budget || count > costly.length) return rounds.map((r) => [...free, ...r]);
  }
}
