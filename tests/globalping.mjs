// Run with node tests/globalping.mjs /path/to/wrangler-dry-run/index.js (about 30 seconds: it waits for the real recheck)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';

const script = readFileSync(process.argv[2], 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `probes(host, limit)` gives the status code each probe sees ('offline' for a lost one), or a number to refuse with. */
async function start(services, probes, settings = {}) {
  const asked = [], alerts = [], measurements = {};
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
    d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: 'local-test-only' },
    async outboundService(request) {
      const { hostname, pathname } = new URL(request.url);
      if (hostname.startsWith('hook')) { alerts.push(hostname + ' ' + await request.text()); return new Response('ok'); }
      if (hostname !== 'api.globalping.io') return new Response('', { status: 500 });
      if (request.method === 'POST') {
        const body = await request.json();
        // Globalping refuses fields it does not know.
        assert.deepEqual(Object.keys(body).filter((k) => !['type', 'target', 'locations', 'limit', 'measurementOptions'].includes(k)), []);
        asked.push({ ...body, auth: request.headers.get('authorization') });
        const answer = probes(body.target, body.limit);
        if (typeof answer === 'number') return Response.json({ error: {} }, { status: answer });
        const id = 'm' + asked.length;
        measurements[id] = answer.map((code) => ({ probe: { city: 'Tehran', country: 'IR' },
          result: code === 'offline' ? { status: 'offline' } : { status: 'finished', statusCode: code, timings: { total: 40 } } }));
        return Response.json({ id }, { status: 202 });
      }
      return Response.json({ status: 'finished', results: measurements[pathname.split('/').pop()] });
    },
  });
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '').split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.batch([
    ...Object.entries(services).map(([id, url]) => db.prepare("INSERT INTO services(id,name,url,check_type,last_status,created_at) VALUES (?,?,?,'globalping','healthy',unixepoch())").bind(id, `name-${id}.`, url)),
    ...Object.entries(settings).map(([k, v]) => db.prepare('INSERT INTO settings VALUES (?, ?)').bind(k, v)),
    ...['a', 'b'].map((id) => db.prepare("INSERT INTO notifications(id,type,config,enabled,created_at) VALUES (?,'webhook',?,1,unixepoch())").bind(id, JSON.stringify({ webhookUrl: `https://hook-${id}.example/x` }))),
  ]);
  const worker = await mf.getWorker();
  return {
    asked, db, mf, cron: () => worker.scheduled({ cron: '* * * * *' }),
    alerts: (id) => alerts.filter((a) => a.includes(`name-${id}.`)).map((a) => a.split('.')[0]).sort(),
    status: (id) => db.prepare('SELECT last_status FROM services WHERE id = ?').bind(id).first('last_status'),
    problem: () => db.prepare("SELECT value FROM settings WHERE key = 'globalping_error'").first('value'),
  };
}

async function votes() {
  // The first probe always fails; what three places see decides.
  const seen = { dead: [500, 500, 200], local: [500, 200, 200], lost: ['offline', 500, 500], up: [200, 200, 200] };
  const w = await start({ dead: 'http://dead.example:8080/health?full=1', local: 'https://local.example/', lost: 'lost.example', up: 'https://up.example/' },
    (host, limit) => (limit === 1 ? [host === 'up.example' ? 200 : 500] : seen[host.split('.')[0]]),
    { workers_plan: 'paid', confirm_down: 'false', globalping_token: 'gp-token', alert_targets: JSON.stringify({ dead: ['b'], lost: ['deleted'] }) });
  await w.cron();
  await sleep(500);
  const [first, second] = w.asked.filter((m) => m.target === 'dead.example');
  assert.deepEqual(first, { type: 'http', target: 'dead.example', locations: [{ magic: 'world' }], limit: 1, auth: 'Bearer gp-token',
    measurementOptions: { protocol: 'HTTP', port: 8080, request: { method: 'GET', path: '/health', query: 'full=1' } } });
  assert.equal(second.limit, 3);
  assert.equal(w.asked.filter((m) => m.target === 'up.example').length, 1);
  // Chosen destinations only; a service whose destinations were all deleted alerts everywhere.
  assert.deepEqual(['dead', 'local', 'lost', 'up'].map(w.alerts), [['hook-b'], [], ['hook-a', 'hook-b'], []]);
  assert.deepEqual(await Promise.all(['dead', 'local', 'lost', 'up'].map(w.status)), ['unhealthy', 'healthy', 'unhealthy', 'healthy']);
  await w.mf.dispose();
}

async function refused() {
  let answer = 401;
  const w = await start({ s: 'https://s.example/path' }, () => answer);
  for (const code of [401, 422, 503]) {
    answer = code;
    await w.cron();
    assert.equal(await w.problem(), String(code));
  }
  // Globalping refusing is not an outage.
  assert.deepEqual([w.alerts('s'), await w.status('s'), w.asked[0].auth], [[], 'healthy', null]);
  answer = [200];
  await w.cron();
  assert.equal(await w.problem(), '');
  await w.mf.dispose();
}

async function panel() {
  const w = await start({}, () => [200], { globalping_token: 'gp-secret-wxyz' });
  const call = async (path, method = 'GET', body, cookie) => (await w.mf.dispatchFetch('http://localhost/api' + path, { method,
    headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) })).json();
  const cookie = 'auth=' + (await call('/auth/login', 'POST', { username: 'admin', password: 'local-test-only' })).token;
  const targets = async () => (await call('/admin/settings', 'GET', undefined, cookie)).alertTargets;
  const data = { name: 'x', url: 'https://x.example/', checkType: 'globalping' };
  const { service: { id } } = await call('/services', 'POST', { ...data, alertTo: ['a'] }, cookie);
  assert.deepEqual(await targets(), { [id]: ['a'] });
  await call('/services/' + id, 'PUT', data, cookie);
  assert.deepEqual(await targets(), { [id]: ['a'] }, 'a save without the choice keeps it');
  await call('/services/' + id, 'PUT', { ...data, alertTo: [] }, cookie);
  assert.deepEqual(await targets(), {});
  // Integrations: added for all services or for none, and turned on everywhere later.
  const other = (await call('/services', 'POST', { ...data, name: 'y' }, cookie)).service.id;
  const add = async (everywhere) => (await call('/notifications', 'POST', { type: 'slack', config: { webhookUrl: 'https://hook.example/n' }, ...(everywhere !== undefined && { everywhere }) }, cookie)).notification.id;
  const skipped = async () => Object.fromEntries((await call('/notifications', 'GET', undefined, cookie)).map((n) => [n.id, n.skippedBy]));
  for (const n of await call('/notifications', 'GET', undefined, cookie)) await call('/notifications/' + n.id, 'DELETE', undefined, cookie);
  const n1 = await add(false);
  assert.deepEqual(await targets(), { [id]: ['none'], [other]: ['none'] });
  await call('/services/' + other, 'PUT', { ...data, alertTo: [] }, cookie);
  const n2 = await add(true);
  assert.deepEqual([await targets(), await skipped()], [{ [id]: [n2] }, { [n1]: 1, [n2]: 0 }]);
  const n3 = await add(false);
  assert.deepEqual([await targets(), await skipped()], [{ [id]: [n2], [other]: [n1, n2] }, { [n1]: 1, [n2]: 0, [n3]: 2 }]);
  await call('/notifications/' + n3, 'PATCH', { enabled: false }, cookie);
  await call('/notifications/' + n3, 'PATCH', { enabled: true, everywhere: true }, cookie);
  assert.deepEqual([await targets(), (await skipped())[n3]], [{ [id]: [n2, n3], [other]: [n1, n2, n3] }, 0]);
  assert.equal((await call('/notifications', 'GET', undefined, cookie)).find((n) => n.id === n3).enabled, true);
  await call('/services/' + other, 'DELETE', undefined, cookie);
  await call('/services/' + id, 'PUT', { ...data, alertTo: ['b'] }, cookie);
  await call('/services/' + id, 'DELETE', undefined, cookie);
  assert.deepEqual(await targets(), {});
  const settings = await call('/admin/settings', 'GET', undefined, cookie);
  assert.equal(settings.globalpingTokenEnd, 'wxyz');
  assert.ok(!JSON.stringify(settings).includes('gp-secret'));
  await w.mf.dispose();
}

await Promise.all([votes(), refused(), panel()]);
console.log('Globalping checks passed');
process.exit(0);
