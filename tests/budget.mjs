import assert from 'node:assert/strict';
import { CHECK_BUDGET, checkCost, planRounds } from '../src/shared/budget.ts';

const make = (n, checkType, p = checkType) => Array.from({ length: n }, (_, i) => ({ id: p + i, checkType }));
for (const services of [[], make(5, 'http'), make(40, 'http'), make(41, 'http'), make(130, 'tcp'),
  [...make(35, 'http'), ...make(9, 'globalping'), ...make(4, 'heartbeat')], make(20, 'globalping')]) {
  const rounds = planRounds(services, CHECK_BUDGET.free);
  for (const r of rounds) {
    assert.ok(r.reduce((n, s) => n + checkCost(s.checkType), 0) <= CHECK_BUDGET.free);
    assert.equal(r.filter((s) => s.checkType === 'heartbeat').length, services.filter((s) => s.checkType === 'heartbeat').length);
  }
  for (const s of services) assert.equal(rounds.filter((r) => r.includes(s)).length, s.checkType === 'heartbeat' ? rounds.length : 1);
}
assert.equal(planRounds(make(40, 'http'), 40).length, 1);
assert.equal(planRounds(make(41, 'http'), 40).length, 2);
console.log('Budget checks passed');
