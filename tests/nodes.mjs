// Servers that run monitorflare-node: reports, questions, alerts and the panel. Run with node tests/nodes.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer } from 'node:net';
import { Miniflare, Response } from 'miniflare';

let siteHits = 0, siteUp = true, cloudflare, alerts = [], mf, db, worker, cookie;
const cron = () => worker.scheduled({ cron: '* * * * *' });
const fetch = (path, method = 'GET', body, headers = {}) => mf.dispatchFetch('http://localhost' + path, { method, headers, body });
const api = async (path, method, body) => {
  const response = await fetch('/api' + path, method, body && JSON.stringify(body), { ...(body && { 'Content-Type': 'application/json' }), cookie });
  return { status: response.status, body: await response.json() };
};

/** Alerts go to `hook`. With `outboundService` nothing leaves this machine, but the Worker cannot open a TCP connection either. */
async function start(hook, outboundService) {
  mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'index.js', contents: readFileSync(process.argv[2], 'utf8') }],
    compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'], d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: 'local-test-only' }, outboundService,
  });
  db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '').split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO notifications(id,type,config,enabled,created_at) VALUES ('h','webhook',?,1,unixepoch())").bind(JSON.stringify({ webhookUrl: hook })).run();
  worker = await mf.getWorker();
  cookie = '';
  cookie = 'auth=' + (await api('/auth/login', 'POST', { username: 'admin', password: 'local-test-only' })).body.token;
}

const now = () => Math.floor(Date.now() / 1000);
const minute = () => Math.floor(now() / 60);
const point = (m, cpu = 10) => [m, cpu, cpu + 5, 6, 3, 0, 1, 50, 20, 0, 0.5, 0.4, 0.3, 1000, 2000, 0, 5e6, 6e6, 12, 40, 30, 200, ...Array(29).fill(7)];
const report = (points, more = {}) => JSON.stringify({ v: '0.1.0', now: now(), host: 'web', os: 'Debian', kernel: '6', cpu: 'x', arch: 'x86_64', cores: 2, up: 9, mem: 100, swap: 0, disks: [['/', 100, 40, 3, 'ext4']], busy: [5, 15], top: [['nginx', 2, 1.5, 1000, 4]], units: [['nginx', 1, 2]], io: [['sda', 1, 2, 3, 4, 5, 6]], cards: [['eth0', 1, 1000, 1, 2, 3, 4, 5, 6, 7]], ports: [[80, 1], [3306, 0]], restart: true, hot: [], p: points, ...more });
const send = async (token, body) => {
  const response = await fetch('/api/node/report', 'POST', body, { authorization: 'Bearer ' + token, 'cf-connecting-ip': '127.0.0.1' });
  return [response.status, await response.text()];
};
const node = async (id) => (await api('/admin/nodes')).body.nodes.find((n) => n.id === id);
const titles = () => alerts.splice(0).map((a) => `${a.event} ${a.title} | ${a.details}`);
const add = async (data) => { const { status, body } = await api('/admin/nodes', 'POST', data); assert.equal(status, 200, JSON.stringify(body)); return body; };

async function push() {
  for (const bad of [{}, { name: ' ' }, { name: 'x', mode: 'ssh' }, { name: 'x', every: 2 }, { name: 'x', port: 80 }, { name: 'x', port: '9797' }, { name: 'x', limits: [1, 2] }, { name: 'x', limits: [1, 2, 101] }, { name: 'x', address: 'a b' }]) {
    assert.equal((await api('/admin/nodes', 'POST', bad)).status, 400, JSON.stringify(bad));
  }
  const { id, token } = await add({ name: 'web', limits: [90, 85, 0] });
  // Only a hash is kept, and neither it nor the token reaches the panel.
  const secret = token.split('.')[1];
  assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM nodes').all()).includes(secret));
  assert.ok(!/token|pull_?key/i.test(JSON.stringify((await api('/admin/nodes')).body)));

  const m = minute();
  assert.deepEqual(await send(token, report([])), [200, '5 90 85 0 0']);
  assert.equal((await node(id)).state, 'up');
  assert.deepEqual([(await send(`${id}.wrong`, report([])))[0], (await send('none.' + secret, report([])))[0], (await send('x', report([])))[0]], [401, 410, 401]);
  for (const bad of ['', '[]', '{}', 'null', report([['x']]), report([[m, 1]]), report([[...point(m), 1]]), report([point(m).with(1, -1)]), report([], { now: 'x' }), report([], { host: 'x'.repeat(140000) })]) assert.equal((await send(token, bad))[0], 400, bad.slice(0, 80));

  // Two hours at once, with repeated, future and very old minutes left out; whole hours become rows of their own.
  const from = m - 100;
  await send(token, report(Array.from({ length: 100 }, (_, i) => point(from + i))));
  await send(token, report([point(from + 98, 77), point(from + 99, 77), point(m, 77), point(m + 50, 77), point(5, 77)], { host: '<b>', disks: [['/', 1, 1], 'x', [5]], busy: 'x', top: [[1, 2]] }));
  const read = async (hours) => (await api(`/admin/nodes/${id}?hours=${hours}`)).body;
  let { points, node: seen } = await read(24);
  assert.deepEqual(points.map((p) => p[0]), Array.from({ length: 101 }, (_, i) => from + i));
  assert.deepEqual([points.at(-2)[1], points.at(-1)[1], seen.info.host, seen.info.disks, seen.info.busy, seen.info.top], [10, 77, '<b>', [['/', 1, 1, 0, ''], ['', 0, 0, 0, '']], [], [['', 2, 0, 0, 0]]]);
  assert.deepEqual(points[0], point(from), 'speeds above 100 are not percent');
  const rows = (await db.prepare('SELECT hour, points FROM node_hours WHERE node_id = ? ORDER BY hour').bind(id).all()).results;
  assert.deepEqual(rows.map((r) => r.hour), [...new Set(points.map((p) => Math.floor(p[0] / 60)))].slice(0, -1));

  assert.deepEqual([seen.info.units, seen.info.ports, seen.info.cards[0].length, seen.info.restart], [[['nginx', 1, 2]], [[80, 1], [3306, 0]], 10, true]);

  // Long charts read averages of ten minutes, and single minutes only for hours that have none.
  const long = (await read(168)).points, whole = rows.at(-1).hour * 60;
  assert.deepEqual(long.filter((p) => p[0] >= whole && p[0] < whole + 60).map((p) => p[0]), [...new Set(points.map((p) => p[0]).filter((x) => x >= whole && x < whole + 60).map((x) => x - (x % 10)))]);
  await db.prepare('DELETE FROM node_long WHERE node_id = ? AND hour = ?').bind(id, rows.at(-1).hour).run();
  assert.equal((await read(720)).points.filter((p) => p[0] >= whole && p[0] < whole + 60).length, points.filter((p) => p[0] >= whole && p[0] < whole + 60).length);

  // Version 0.1 sends fewer numbers.
  const early = await add({ name: 'early' });
  assert.equal((await send(early.token, report([point(m - 1).slice(0, 22), point(m)])))[0], 200);
  assert.deepEqual((await read(1)).node.name, 'web');
  await api('/admin/nodes/' + early.id, 'DELETE');

  // A server whose clock is three hours behind lands in the right hour.
  const late = await add({ name: 'late' });
  await send(late.token, report([point(m - 180)], { now: now() - 3 * 3600 }));
  assert.equal((await node(late.id)).last[0], m);
  await api('/admin/nodes/' + late.id, 'DELETE');
  assert.equal((await send(late.token, report([])))[0], 410);

  // Limits: once when it starts, once when it ends, nothing while it lasts or when the server cannot tell yet.
  assert.deepEqual(titles(), []);
  const hot = (list) => send(token, report([], { hot: list, p: [] }));
  await hot(['cpu']); await hot(['cpu', 'mem', 'bad']); await hot(null); await hot(['mem']); await hot([]);
  assert.deepEqual(titles().map((t) => t.split('|')[0].trim()), ['server.problem سرور web از حد مجاز گذشت', 'server.problem سرور web از حد مجاز گذشت', 'server.ok سرور web به حالت عادی برگشت', 'server.ok سرور web به حالت عادی برگشت']);

  // Reports at the same moment lose nothing and alert once.
  assert.deepEqual((await Promise.all([hot(['disk']), hot(['disk']), hot(['disk']), send(token, report([point(m + 1)], { hot: ['disk'] }))])).map((r) => r[0]), [200, 200, 200, 200]);
  assert.equal(titles().length, 1);
  assert.equal((await node(id)).last[0], m + 1);
  await hot([]); titles();

  // Down after two missed reports, told once, and up again with the next one.
  const silent = (s) => db.prepare('UPDATE nodes SET seen_at = ? WHERE id = ?').bind(now() - s, id).run();
  await silent(640); await cron(); assert.deepEqual(titles(), []);
  await silent(680); await cron(); await cron();
  assert.deepEqual([titles(), (await node(id)).state], [['server.problem سرور web قطع شد | ۱۱ دقیقه است که گزارشی نرسیده.'], 'down']);
  await send(token, report([]));
  assert.deepEqual([titles(), (await node(id)).state], [['server.ok سرور web دوباره در دسترس است | ۱۱ دقیقه از سرور خبری نبود.'], 'up']);

  // A new token ends the old one, without an outage for it.
  const { body: { token: next } } = await api(`/admin/nodes/${id}/token`, 'POST');
  assert.deepEqual([(await send(token, report([])))[0], (await send(next, report([])))[0]], [401, 200]);
  await api('/admin/nodes/' + id, 'PUT', { name: 'web 2', every: 1, limits: [50, 0, 0] });
  assert.deepEqual(await send(next, report([])), [200, '1 50 0 0 0']);

  // An open page: the server's waiting request ends when someone looks, and its readings stay out of the history.
  const live = async () => (await api(`/admin/nodes/${id}/live`)).body;
  const knock = async (body = '') => (await (await fetch('/api/node/live', 'POST', body, { authorization: 'Bearer ' + next })).text());
  assert.deepEqual(await live(), { supported: false }, 'version 0.1 has no live numbers');
  await send(next, report([], { v: '0.4.0' }));
  assert.equal(await knock(report([point(minute())])), '0 0', 'nobody is looking');
  const waiting = knock();
  assert.deepEqual(await live(), { supported: true });
  assert.equal(await waiting, '1');
  const before = (await read(24)).points.length;
  assert.deepEqual([await knock(report([point(minute(), 33)], { host: 'live' })), await knock('{}')], ['1', 'Invalid report']);
  const seenLive = await live();
  assert.deepEqual([seenLive.point[1], seenLive.info.host, (await read(24)).points.length, (await node(id)).info.host], [33, 'live', before, 'web']);
  // A slower pace: the answer that lets the server send again comes later.
  assert.equal((await api(`/admin/nodes/${id}/live?every=10`)).body.point[1], 33);
  const started = Date.now();
  assert.deepEqual([await knock(report([point(minute(), 34)])), Date.now() - started > 4900], ['1', true]);
  // Newer programs are told the pace, and closing the page ends it at once.
  await send(next, report([], { v: '0.5.0' }));
  await api(`/admin/nodes/${id}/live?every=1`);
  assert.equal(await knock(report([point(minute(), 35)])), '1 1');
  await api(`/admin/nodes/${id}/live?every=0`);
  assert.equal(await knock(report([point(minute())])), '0 0');
  assert.deepEqual((await api(`/admin/nodes/${id}/live?every=1`)).body, { supported: true });
  await api(`/admin/nodes/${id}/live?every=0`);
  await send(next, report([], { v: '0.4.0' }));
  assert.equal((await fetch('/api/node/live', 'POST', '', { authorization: `Bearer ${id}.wrong` })).status, 401);
  assert.equal((await api('/admin/nodes/none/live')).status, 404);

  // A service that follows the server: its health, its outage told once by the service, and limits only when chosen.
  assert.equal((await api('/services', 'POST', { name: 'follow', url: 'https://x.y', checkType: 'node' })).status, 500);
  const { service } = (await api('/services', 'POST', { name: 'follow', url: 'node:' + id, checkType: 'node' })).body;
  const health = async () => (await db.prepare('SELECT last_status FROM services WHERE id = ?').bind(service.id).first('last_status'));
  const check = async (keyword) => (await api('/admin/test-check', 'POST', { url: 'node:' + id, checkType: 'node', keyword })).body;
  assert.deepEqual([await health(), titles()], ['healthy', []]);
  await send(next, report([], { v: '0.4.0', hot: ['cpu'] })); titles();
  assert.deepEqual([(await check('')).isHealthy, (await check('limits')).error], [true, 'Over the limit: CPU']);
  await send(next, report([], { v: '0.4.0' })); titles();
  await silent(1000); await cron(); await cron();
  let told = alerts.splice(0);
  assert.deepEqual([told.length, await health(), (await node(id)).state, JSON.stringify(told).includes('follow')], [1, 'unhealthy', 'down', true]);
  await send(next, report([], { v: '0.4.0' })); await cron();
  told = alerts.splice(0);
  assert.deepEqual([told.length, await health()], [1, 'healthy']);
  await api('/admin/nodes/' + id, 'DELETE');
  assert.equal((await check('')).error, 'The server was removed from the panel');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM node_hours').first('n'), 0);
}

async function pull() {
  // Speaks like the program: src/pull.rs in monitorflare-node.
  const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
  let key, answer = () => report([]), questions = [];
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (data) => {
      const [, text, tag] = /^(.*) (\w+)\n$/.exec(String(data));
      if (hmac(hmac(key, 'ask'), text).toString('hex') !== tag) return socket.destroy();
      questions.push(text.split(' '));
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', hmac(key, 'answer'), iv).setAAD(Buffer.from(answer.nonce ?? text.split(' ')[1]));
      socket.end(Buffer.concat([iv, cipher.update(answer()), cipher.final(), cipher.getAuthTag()]));
    });
  });
  const listen = (port = 0) => new Promise((done) => server.listen(port, '127.0.0.1', () => done(server.address().port)));
  const port = await listen();
  const { id, token } = await add({ name: 'db', mode: 'pull', every: 1, port, limits: [90, 90, 0] });
  key = hmac(token.split('.')[1], 'monitorflare pull');
  await cron();
  assert.equal(questions.length, 0, 'nothing to ask before the server said hello');
  const m = minute();
  assert.deepEqual(await send(token, report([point(m - 3)])), [200, `1 90 90 0 ${port}`]);
  assert.equal((await node(id)).state, 'new', 'saying hello does not prove that the port is open');

  answer = () => report([point(m - 2), point(m - 1)]);
  await cron();
  let n = await node(id);
  assert.deepEqual([n.state, n.closed, n.last[0], questions[0].slice(2)], ['up', false, m - 1, [String(m - 4), '90', '90', '0']]);
  await cron();
  assert.equal(questions.length, 1, 'not before its minute');

  // Wrong answers and a closed port: down after three, told once; its own reports do not bring it back.
  const due = () => db.prepare('UPDATE nodes SET asked_at = 0 WHERE id = ?').bind(id).run();
  answer.nonce = 'other';
  await due(); await cron();
  assert.deepEqual([(await node(id)).closed, (await node(id)).state], [true, 'up']);
  await new Promise((done) => server.close(done));
  for (let i = 0; i < 3; i++) { await due(); await cron(); }
  assert.equal((await send(token, report([point(m)])))[0], 200);
  n = await node(id);
  assert.deepEqual([titles().map((t) => t.split(' | ')[1]), n.state, n.last[0]], [['۳ بار پشت سر هم به درخواست جواب نداد.'], 'down', m]);
  await listen(port); answer = () => report([], { hot: ['mem'] });
  await due(); await cron();
  assert.deepEqual([titles().length, (await node(id)).state, (await node(id)).closed], [2, 'up', false]);

  // An open page asks it directly.
  await send(token, report([], { v: '0.4.0' }));
  answer = () => report([point(minute(), 44)], { v: '0.4.0' });
  const { body: now_ } = await api(`/admin/nodes/${id}/live`);
  assert.deepEqual([now_.supported, now_.point[1], questions.at(-1)[0], questions.at(-1).length], [true, 44, 'LIVE', 2]);

  // Changing to the other way needs no new command.
  await api('/admin/nodes/' + id, 'PUT', { name: 'db', mode: 'push', port });
  assert.deepEqual([(await node(id)).state, (await send(token, report([])))[1], (await node(id)).state, titles().length], ['new', '5 90 90 90 0', 'up', 1]);
  server.close();
}

/** Servers that check services: the list goes out with the plan, the majority decides, and Cloudflare is asked only without one. */
async function agents() {
  const service = async (data) => { const r = await api('/services', 'POST', { method: 'GET', timeout: 5000, expectedStatus: 200, ...data }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id ?? r.body.service.id; };
  const site = await service({ name: 'site', url: 'https://site.example/', checkType: 'direct', keyword: 'سلام', headers: { 'X-Key': 'a b' } });
  const [a, b, c] = [await add({ name: 'a' }), await add({ name: 'b' }), await add({ name: 'c' })];
  const say = async (n, checks, v = '0.6.0') => (await send(n.token, report([], { v, ...(checks && { checks }) })))[1].split('\n');
  for (const bad of [null, {}, { nodes: 'x', services: [] }, { nodes: ['a b'], services: [] }]) assert.equal((await api('/admin/agents', 'PUT', bad)).status, 400);
  assert.equal((await say(a)).length, 1, 'not chosen');
  const choose = (nodes, services = [site]) => api('/admin/agents', 'PUT', { nodes: nodes.map((n) => n.id), services });
  await choose([a, b, c]);
  assert.equal((await say(a, undefined, '0.5.0')).length, 1, 'an older program takes the plan only');
  const [plan, version, ...lines] = await say(a);
  assert.deepEqual([plan, lines.length, lines[0].split(' ').slice(1)], ['5 90 90 90 0', 1, ['http', '5000', 'GET', '200', 'https%3A%2F%2Fsite.example%2F', encodeURIComponent('سلام'), 'X-Key', 'a%20b']]);
  assert.deepEqual(await say(a, { v: version, r: [] }), [plan, version], 'the same list is not sent twice');
  const key = lines[0].split(' ')[0];
  const vote = (n, ok, ms = 40) => say(n, { v: version, r: [[key, ok, ms, ok ? 200 : 0, ok ? '' : 'timed out'], ['bad'], 5] });
  const told = () => alerts.filter((x) => x.service?.name === 'site').length;
  const state = async () => (await db.prepare('SELECT last_status AS s FROM services WHERE id = ?').bind(site).first()).s;

  // Everything is fine: no request leaves Cloudflare.
  siteHits = 0; siteUp = false; alerts = [];
  await vote(a, 1); await vote(b, 1); await vote(c, 1);
  await cron();
  assert.deepEqual([await state(), siteHits, told()], ['healthy', 0, 0]);
  // One of three cannot reach it: that is the agent's own trouble.
  await vote(a, 0); await cron();
  assert.deepEqual([await state(), siteHits, told()], ['healthy', 0, 0]);
  await vote(b, 0); await cron();
  assert.deepEqual([await state(), siteHits, told()], ['unhealthy', 0, 1], JSON.stringify(alerts));
  assert.match(JSON.stringify(alerts), /2 of 3 agents: timed out/);
  await cron();
  assert.equal(told(), 1, 'told once');
  const { body } = await api('/admin/agents');
  assert.deepEqual(body.services.find((s) => s.id === site).ballots.map((x) => [x.node, x.ok]).sort(), [['a', false], ['b', false], ['c', true]]);
  await vote(a, 1); await vote(b, 1); await cron();
  assert.deepEqual([await state(), told(), siteHits], ['healthy', 2, 0]);

  // A tie, or one agent alone: Cloudflare looks too and has the last word.
  await choose([a, b]); siteUp = true;
  await vote(a, 0); await cron();
  assert.deepEqual([await state(), siteHits], ['healthy', 1]);
  await choose([a]); await cron();
  assert.deepEqual([await state(), siteHits], ['healthy', 2]);
  // Old words do not count, nor do those from before the service was changed.
  await vote(a, 1); await cron();
  assert.equal(siteHits, 2);
  await db.prepare('UPDATE node_votes SET at = at - 700').run(); await cron();
  assert.equal(siteHits, 3);
  await vote(a, 1); await db.prepare("UPDATE services SET url = 'https://site.example/new' WHERE id = ?").bind(site).run(); await cron();
  assert.equal(siteHits, 4);
  assert.equal((await say(a, { v: version, r: [] })).length, 3, 'a changed service is sent again');
  for (const n of [a, b, c]) await api('/admin/nodes/' + n.id, 'DELETE');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM node_votes').first('n'), 0);
  await api('/services/' + site, 'DELETE');
  alerts = [];
}

async function usage() {
  assert.equal((await api('/admin/usage')).body.problem, 'token');
  await api('/admin/settings', 'PUT', { cfApiToken: 'test-value', cfAccountId: 'acc', cfWorkerName: 'mine' });
  cloudflare = { errors: [{ message: 'not authorized for that account' }], data: null };
  assert.equal((await api('/admin/usage')).body.problem, 'permission');
  const date = new Date().toISOString().slice(0, 10);
  cloudflare = { data: { viewer: { accounts: [{ rows: [
    { sum: { requests: 700, rowsRead: 5, rowsWritten: 2 }, dimensions: { date, scriptName: 'mine' } }, { sum: { requests: 300, rowsRead: 5, rowsWritten: 2 }, dimensions: { date, scriptName: 'other' } }] }] } } };
  const { body } = await api('/admin/usage');
  assert.deepEqual([body.days.length, body.days.at(-1), body.size > 0, JSON.stringify(body).includes('test-value')], [7, { date, requests: 1000, mine: 700, read: 10, written: 4 }, true, false]);
}

async function downloads() {
  const script = await (await fetch('/node.sh')).text();
  assert.equal(script, "MF_URL='http://localhost'\nexport MF_URL\nfile install.sh");
  assert.equal(await (await fetch('/node/monitorflare-node-x86_64.sha256')).text(), 'file monitorflare-node-x86_64.sha256');
  for (const bad of ['install.sh', 'monitorflare-node-mips', 'monitorflare-node-x86_64%2F..%2Fx']) assert.equal((await fetch('/node/' + bad)).status, 404);
}

await start('https://hook.example/x', async (request) => {
  const { hostname, pathname } = new URL(request.url);
  if (hostname === 'hook.example') { alerts.push(await request.json()); return new Response('ok'); }
  if (hostname === 'site.example') { siteHits++; return new Response(siteUp ? 'سلام' : '', { status: siteUp ? 200 : 500 }); }
  if (hostname === 'api.cloudflare.com') return Response.json(cloudflare);
  if (hostname === 'github.com') return new Response(pathname.includes('/releases/download/v') ? 'file ' + pathname.split('/').pop() : '', { status: 200 });
  return new Response('', { status: 500 });
});
await downloads();
await push();
await agents();
await usage();
await mf.dispose();

const hook = createHttp((request, response) => {
  let body = '';
  request.on('data', (part) => (body += part)).on('end', () => { alerts.push(JSON.parse(body)); response.end('ok'); });
});
await new Promise((done) => hook.listen(0, '127.0.0.1', done));
await start(`http://127.0.0.1:${hook.address().port}/`);
await pull();
console.log('Server checks passed');
await mf.dispose();
process.exit(0);
