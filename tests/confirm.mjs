// Run with node tests/confirm.mjs /path/to/wrangler-dry-run/index.js (about 45 seconds: it waits for the real rechecks)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';

const script = readFileSync(process.argv[2], 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A Worker with `services` ({ id: answers }); answers are the statuses of its checks, the last one repeating. */
async function start(services, settings = {}, fields = {}) {
  const hits = {}, alerts = [], telegram = [];
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
    d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: 'local-test-only' },
    async outboundService(request) {
      const { hostname } = new URL(request.url);
      if (hostname === 'hook.example') { const b = await request.text(); alerts.push(b); return new Response('ok'); }
      if (hostname === 'api.telegram.org') {
        telegram.push({ method: request.url.split('/').pop(), ...await request.json() });
        return Response.json({ ok: true, result: { message_id: 40 + telegram.length } });
      }
      const id = hostname.split('.')[0];
      hits[id] = [...(hits[id] ?? []), Date.now()];
      return new Response('', { status: services[id][Math.min(hits[id].length, services[id].length) - 1] });
    },
  });
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '').split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.batch([
    ...Object.keys(services).map((id) => db.prepare('INSERT INTO services(id,name,url,max_retries,last_status,created_at) VALUES (?,?,?,?,?,unixepoch())')
      .bind(id, `name-${id}.`, `https://${id}.example`, fields[id]?.retries ?? 1, fields[id]?.status ?? 'healthy')),
    ...Object.entries(settings).map(([k, v]) => db.prepare('INSERT INTO settings VALUES (?, ?)').bind(k, v)),
    db.prepare(`INSERT INTO notifications(id,type,config,enabled,created_at) VALUES ('n','webhook','{"webhookUrl":"https://hook.example/x"}',1,unixepoch())`),
  ]);
  const worker = await mf.getWorker();
  return {
    hits, db, mf, telegram,
    cron: () => worker.scheduled({ cron: '* * * * *' }),
    alerts: (id) => alerts.filter((a) => a.includes(`name-${id}.`)).length,
    row: (id) => db.prepare('SELECT last_status AS status, consecutive_fails AS fails FROM services WHERE id = ?').bind(id).first(),
    page: async () => Object.fromEntries((await (await mf.dispatchFetch('http://localhost/api/services?summary=1&t=' + Date.now())).json()).map((s) => [s.id, s.lastStatus])),
  };
}

async function confirmations() {
  const w = await start({ up: [200], dead: [500], blip: [500, 200], late: [500, 500, 200], paused: [500], twice: [500], back: [200], already: [500] },
    {}, { twice: { retries: 2 }, back: { status: 'unhealthy' }, already: { status: 'unhealthy' } });
  const run = w.cron();
  await sleep(8000);
  // Not confirmed yet: no alert, and the status page does not call it an outage.
  assert.equal(w.alerts('dead'), 0);
  assert.equal((await w.page()).dead, 'healthy');
  assert.equal(w.alerts('back'), 1);
  await w.db.prepare("UPDATE services SET last_status = 'paused' WHERE id = 'paused'").run();
  await run;
  while (!w.alerts('dead')) await sleep(500);
  await sleep(500);
  const count = (id) => [w.hits[id].length, w.alerts(id)];
  assert.deepEqual(['up', 'dead', 'blip', 'late', 'paused', 'twice', 'already'].map(count), [[1, 0], [3, 1], [2, 0], [3, 0], [3, 0], [1, 0], [1, 0]]);
  for (const i of [1, 2]) assert.ok(Math.abs(w.hits.dead[i] - w.hits.dead[i - 1] - 20_000) < 3000);
  assert.deepEqual(await w.row('dead'), { status: 'unhealthy', fails: 3 });
  assert.deepEqual(await w.row('blip'), { status: 'healthy', fails: 0 });
  assert.equal((await w.row('paused')).status, 'paused');
  assert.equal((await w.row('already')).status, 'unhealthy');
  const page = await w.page();
  assert.deepEqual([page.dead, page.blip, page.late], ['unhealthy', 'healthy', 'healthy']);
  await w.mf.dispose();
}

// The next minute's run starts while the first one still waits.
async function overlap() {
  const w = await start({ dead: [500] });
  const runs = [w.cron()];
  await sleep(10_000);
  runs.push(w.cron());
  await Promise.all(runs);
  await sleep(500);
  assert.equal(w.alerts('dead'), 1);
  assert.equal((await w.row('dead')).status, 'unhealthy');
  await w.mf.dispose();
}

// The free plan's requests are used up by 40 services: later runs confirm instead.
async function full() {
  const ids = Array.from({ length: 40 }, (_, i) => 's' + i);
  const w = await start(Object.fromEntries(ids.map((id) => [id, [500]])));
  for (const alerts of [0, 0, 1, 1]) {
    await w.cron();
    assert.ok(ids.every((id) => w.alerts(id) === alerts), `${alerts}`);
  }
  assert.ok(ids.every((id) => w.hits[id].length === 4));
  await w.mf.dispose();
}

async function off() {
  // One service alerts nobody by choice; one had chosen an integration that is gone, so it alerts all.
  const w = await start({ dead: [500], quiet: [500], lost: [500] }, { confirm_down: 'false', alert_targets: '{"quiet":["none"],"lost":["gone"]}' });
  await w.cron();
  assert.deepEqual([w.hits.dead.length, w.alerts('dead'), w.alerts('quiet'), w.alerts('lost')], [1, 1, 0, 1]);
  await w.mf.dispose();
}

// The recovery answers the message that told about the outage, and its id is not kept after that.
async function replies() {
  const custom = 'My own text {{service_name}}';
  const w = await start({ flap: [500, 500, 200, 500, 200] }, { confirm_down: 'false', reminder_minutes: '15', down_template: custom });
  await w.db.prepare(`INSERT INTO notifications(id,type,config,enabled,created_at) VALUES ('t','telegram','{"botToken":"1:x","chatId":"-100"}',1,unixepoch())`).run();
  const kept = async () => (await w.db.prepare('SELECT chat_id, message_id FROM alert_messages').all()).results;
  const down = (minutes) => w.db.prepare('UPDATE services SET last_checked_at = unixepoch() - ?').bind(minutes * 60).run();
  await w.cron();
  assert.deepEqual(await kept(), [{ chat_id: '-100', message_id: 41 }]);
  await down(15);
  await w.cron();
  assert.equal(w.telegram.length, 2);
  assert.equal(w.telegram[1].text, '🔁 *هنوز قطع است* (۱۵ دقیقه)\n\nMy own text name-flap.');
  assert.deepEqual(await kept(), [{ chat_id: '-100', message_id: 41 }]);
  await w.cron();
  assert.deepEqual(w.telegram.map((m) => m.reply_parameters?.message_id), [undefined, undefined, 41]);
  assert.deepEqual(await kept(), []);
  await w.cron();
  await w.cron();
  assert.equal(w.telegram[4].reply_parameters.message_id, 44);

  // Test messages: both go out, and leave when the panel asks, or by the cron once their minute is over.
  const post = (path, method, json, cookie) => w.mf.dispatchFetch('http://localhost/api' + path, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(json) });
  const { token } = await (await post('/auth/login', 'POST', { username: 'admin', password: 'local-test-only' }, '')).json();
  const test = async () => {
    w.telegram.length = 0;
    assert.equal((await (await post('/admin/alert-test', 'POST', { recoveryTemplate: 'back {{service_name}}', alertLang: 'en' }, 'auth=' + token)).json()).seconds, 60);
    assert.deepEqual(w.telegram.map((m) => [m.method, m.reply_parameters?.message_id]), [['sendRichMessage', undefined], ['sendMessage', 41]]);
    assert.equal(w.telegram[1].text, 'back Test service');
    assert.equal((await kept()).length, 2);
  };
  const deleted = () => w.telegram.filter((m) => m.method === 'deleteMessage').map((m) => m.message_id).sort();
  await test();
  assert.equal((await post('/admin/alert-test', 'DELETE', {}, 'auth=' + token)).status, 200);
  assert.deepEqual([deleted(), await kept()], [[41, 42], []]);
  await test();
  await w.cron();
  assert.equal(deleted().length, 0);
  await w.db.prepare("UPDATE alert_messages SET service_id = replace(service_id, substr(service_id, 6, 13), '1000')").run();
  await w.cron();
  assert.deepEqual([deleted(), await kept()], [[41, 42], []]);
  await w.mf.dispose();
}

await Promise.all([confirmations(), overlap(), full(), off(), replies()]);
console.log('Confirmation checks passed');
process.exit(0);
