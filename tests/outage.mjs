import assert from 'node:assert/strict';
import { crossed, downSince } from '../src/shared/outage.ts';

// One reminder per period whatever the check interval; the start of the outage is not one.
for (const step of [1, 2, 3, 5, 10, 20]) for (const every of [5, 30, 60]) {
  let sent = 0;
  for (let m = 0; m <= 600; m += step) if (crossed(m, step, every)) sent++;
  assert.equal(sent, Math.min(600 / every, 600 / step), `step ${step}, every ${every}`);
}
assert.equal(crossed(0, 1, 30), false);
assert.equal(downSince({ lastCheckedAt: 1000, createdAt: 0 }), 1000);
assert.equal(downSince({ checkType: 'heartbeat', lastCheckedAt: 1000, heartbeatInterval: 60, createdAt: 0 }), 61000);
console.log('Outage checks passed');
