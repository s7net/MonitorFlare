// Run with node tests/release.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';

const script = readFileSync(process.argv[2], 'utf8');
const markers = script.match(/mf-build-[0-9a-f]{12}/g);
assert.equal(markers?.length, 1);
const [build] = markers;
let bundle = script;
let unavailable = false;
let fallback = 0;
let feedAvailable = true;
let uploads = 0;
const secret = process.argv.includes('--legacy') ? '' : 'test-worker-secret';
const mf = new Miniflare({
  modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
  d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: 'local-test-only', CF_API_TOKEN: secret },
  async outboundService(request) {
    const { hostname, pathname } = new URL(request.url);
    if (hostname === 'api.github.com') return unavailable ? new Response('', { status: 403 }) : new Response('a'.repeat(40));
    if (hostname === 'github.com' && pathname.endsWith('/commits/main.atom')) {
      return new Response(feedAvailable ? '<entry><id>tag:github.com,2008:Grit::Commit/' + 'a'.repeat(40) + '</id></entry>' : '');
    }
    if (hostname === 'raw.githubusercontent.com') {
      if (pathname.includes('/main/')) {
        fallback++;
        assert.equal(new URL(request.url).searchParams.get('current'), build);
      } else {
        assert.ok(pathname.includes('/' + 'a'.repeat(40) + '/'));
      }
      return new Response(bundle);
    }
    if (hostname === 'api.cloudflare.com') {
      assert.equal(request.headers.get('authorization'), 'Bearer ' + (secret || 'fake'));
      if (request.method === 'PUT') {
        const body = await request.text();
        assert.ok(body.includes('filename="index.js"') && body.includes('keep_bindings'));
        assert.ok(body.includes('secret_text'));
        if (secret) assert.ok(!body.includes(secret));
        uploads++;
      }
      return Response.json({ success: true, result: { bindings: [{ type: 'd1', name: 'DB', id: 'local' }] } });
    }
    throw new Error('Unexpected request');
  },
});
try {
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter(n => n.endsWith('.sql')).sort()) {
    const sql = readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '');
    for (const stmt of sql.split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO settings VALUES ('status_language','fa')").run();
  await db.prepare("INSERT INTO services(id,name,url,created_at) VALUES ('s','Website','https://example.com',unixepoch())").run();
  await db.prepare(`INSERT INTO health_checks(id,service_id,status,response_time,timestamp)
    VALUES ('a','s','healthy',48,unixepoch()), ('b','s','unhealthy',0,unixepoch()-3600),
    ('c','s','unhealthy',0,unixepoch()-3600), ('d','s','healthy',61,unixepoch()-172800),
    ('e','s','healthy',34,unixepoch()-864000)`).run();
  const fetch = (path, init) => mf.dispatchFetch('http://localhost' + path, init);
  const html = await (await fetch('/')).text();
  for (const view of ['uptime', 'incidents']) {
    const page = await fetch('/' + view);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes('"view":"' + view + '"'));
  }
  assert.match(html, /lang="en" dir="ltr"/);
  assert.doesNotMatch(html, /vazirmatn/);
  const json = async (path, init) => {
    const result = await fetch('/api' + path, init);
    const body = await result.text();
    assert.equal(result.status, 200, body.slice(0, 100));
    return JSON.parse(body);
  };
  assert.equal((await json('/version')).build, build);
  assert.equal((await json('/services?summary=1'))[0].latency, 48);
  assert.deepEqual(await json('/incidents/history'), []);
  assert.equal((await json('/services/s/hourly')).reduce((n,r) => n+r.down, 0), 1);
  for (const [days, slots, total] of [[1,96,3],[7,84,4],[30,90,5]]) {
    const data = await json('/uptime?days=' + days);
    assert.equal(data.slots, slots);
    assert.equal(data.rows.reduce((n,r) => n+r.total, 0), total);
    assert.ok(data.rows.every(r => Number.isInteger(r.slot) && r.slot >= 0 && r.slot < slots));
  }
  const headers = { 'Content-Type': 'application/json' };
  const login = await json('/auth/login', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password: 'local-test-only' }) });
  headers.cookie = 'auth=' + login.token;
  const post = (path, data) => json(path, { method: 'POST', headers, body: JSON.stringify(data) });
  assert.equal((await fetch('/api/admin/passkeys')).status, 401);
  await assert.rejects(post('/admin/passkeys/options', { name: 'Test', password: 'wrong' }));
  const registration = await post('/admin/passkeys/options', { name: 'Test', password: 'local-test-only' });
  assert.equal(registration.options.rp.id, 'localhost');
  assert.equal(registration.options.authenticatorSelection.userVerification, 'required');
  await assert.rejects(post('/admin/passkeys/register', { token: registration.token, response: {} }));
  assert.deepEqual(await json('/admin/passkeys', { headers }), []);
  const serviceAppearance = { s: { country: 'DE', logo: 'https://example.com/logo.png' } };
  await json('/admin/settings', { method: 'PUT', headers, body: JSON.stringify({
    serviceAppearance, cfApiToken: 'fake', cfAccountId: 'local', cfWorkerName: 'test',
  }) });
  assert.deepEqual((await json('/settings')).serviceAppearance, serviceAppearance);
  const saved = await json('/admin/settings', { headers });
  assert.equal(saved.hasWorkerToken, Boolean(secret));
  if (secret) {
    assert.equal(saved.cfApiToken, undefined);
    assert.equal(await db.prepare("SELECT value FROM settings WHERE key='cf_api_token'").first(), null);
    assert.ok(!JSON.stringify(await json('/admin/backup', { headers })).includes(secret));
    assert.ok(!JSON.stringify(saved).includes(secret));
  }
  const put = (path, data) => json(path, { method: 'PUT', headers, body: JSON.stringify(data) });
  const group = (name, previous) => put('/admin/groups', { name, previous });
  const admin = () => json('/admin/settings', { headers });
  assert.equal((await fetch('/api/admin/groups', { method: 'PUT' })).status, 401);
  await db.prepare("UPDATE services SET group_name='Legacy' WHERE id='s'").run();
  await group('Core');
  assert.deepEqual((await admin()).serviceGroups.sort(), ['Core', 'Legacy']);
  await assert.rejects(group(' core '));
  await assert.rejects(group('Core', 'Legacy'));
  const { service } = await json('/services', { method: 'POST', headers, body: JSON.stringify({
    name: 'Heartbeat', groupName: 'Core', url: 'https://example.com/ping', checkType: 'heartbeat', heartbeatInterval: 300,
  }) });
  assert.equal(service.showUrl, false);
  const pause = paused => put('/admin/monitoring/' + service.id, { paused });
  const historyCount = async () => (await json('/services/' + service.id + '/checks')).length;
  const beforePause = await historyCount();
  await pause(true);
  assert.equal((await json('/services', { headers })).find(s => s.id === service.id).paused, true);
  assert.ok(!(await json('/services?summary=1')).some(s => s.id === service.id));
  assert.equal((await json('/heartbeat/' + service.heartbeatToken)).paused, true);
  assert.equal(await historyCount(), beforePause);
  await pause(false);
  assert.equal((await json('/services', { headers })).find(s => s.id === service.id).paused, false);
  assert.equal((await json('/services?summary=1')).find(s => s.id === service.id).displayUrl, undefined);
  assert.equal((await json('/services?summary=1')).find(s => s.id === 's').displayUrl, 'https://example.com');
  const groupOf = async id => (await json('/services?summary=1')).find(s => s.id === id).groupName;
  assert.equal(await groupOf(service.id), 'Core');
  const reorder = order => put('/admin/groups', { order });
  const publicOrder = async () => (await json('/services?summary=1')).map(s => s.groupName);
  await reorder(['Core', 'Legacy']);
  assert.deepEqual(await publicOrder(), ['Core', 'Legacy']);
  await reorder(['Legacy', 'Core']);
  assert.deepEqual(await publicOrder(), ['Legacy', 'Core']);
  await assert.rejects(reorder(['Core', 'Core']));
  await assert.rejects(reorder(['Core']));
  await reorder(['Core', 'Legacy']);
  await group('Jobs', 'Core');
  assert.deepEqual((await admin()).serviceGroups, ['Jobs', 'Legacy']);
  assert.equal(await groupOf(service.id), 'Jobs');
  const moveGroup = (name, parent, previous) => put('/admin/groups', { name, parent, previous });
  await moveGroup('Parent', '');
  await moveGroup('Branch', 'Parent');
  await moveGroup('Jobs', 'Branch', 'Jobs');
  await assert.rejects(moveGroup('Parent', 'Jobs', 'Parent'));
  await assert.rejects(moveGroup('Branch', 'Missing', 'Branch'));
  await group('Region', 'Branch');
  const pathOf = async id => (await json('/services?summary=1')).find(s => s.id === id).groupPath;
  assert.deepEqual(await pathOf(service.id), ['Parent', 'Region', 'Jobs']);
  await db.prepare("INSERT INTO services(id,name,url,group_name,created_at) VALUES ('b','Replica','https://example.com','Jobs',unixepoch())").run();
  const orderJobs = order => put('/admin/service-order', { group: 'Jobs', order });
  await assert.rejects(orderJobs(['s', service.id]));
  await assert.rejects(orderJobs(['b', 'b']));
  await orderJobs(['b', service.id]);
  for (const path of ['/services', '/services?summary=1']) {
    assert.deepEqual((await json(path, { headers })).filter(s => s.groupName === 'Jobs').map(s => s.id), ['b', service.id]);
  }
  await group(null, 'Region');
  assert.deepEqual(await pathOf(service.id), ['Parent', 'Jobs']);
  await group(null, 'Parent');
  assert.deepEqual(await pathOf(service.id), ['Jobs']);
  await group(null, 'Jobs');
  assert.equal(await groupOf(service.id), null);
  assert.equal(await groupOf('s'), 'Legacy');
  await group(null, 'Legacy');
  assert.equal((await json('/services/s/checks')).length, 5);
  await put('/admin/settings', { baseUrl: 'Status.Example.com/' });
  assert.equal((await admin()).baseUrl, 'https://status.example.com');
  assert.equal((await admin()).cfWorkerName, 'test');
  assert.ok((await (await fetch('/incidents.rss')).text()).includes('https://status.example.com/'));
  for (const baseUrl of ['https://example.com/path', 'http://example.com', 'https://admin@example.com']) {
    await assert.rejects(put('/admin/settings', { baseUrl }));
  }
  assert.equal((await admin()).baseUrl, 'https://status.example.com');
  const version = () => json('/admin/version?refresh=1', { headers });
  const update = () => json('/admin/system-update', { method: 'POST', headers: { cookie: headers.cookie } });
  assert.equal((await version()).upToDate, true);
  assert.equal((await version()).canUpdate, true);
  assert.equal((await update()).buildId, build);
  assert.equal(uploads, 0);
  assert.equal(fallback, 0);
  const { builtAt } = await json('/version');
  const next = script.replace(build, 'mf-build-123456abcdef');
  bundle = next.replace(builtAt, new Date(Date.parse(builtAt) + 60000).toISOString());
  assert.equal((await version()).upToDate, false);
  assert.equal((await update()).buildId, 'mf-build-123456abcdef');
  assert.equal(uploads, 1);
  bundle = 'invalid';
  await assert.rejects(version);
  unavailable = true;
  bundle = next.replace(builtAt, new Date(Date.parse(builtAt) + 60000).toISOString());
  assert.equal((await version()).commit, 'a'.repeat(40));
  feedAvailable = false;
  bundle = script;
  assert.equal((await version()).upToDate, true);
  assert.equal((await update()).buildId, build);
  bundle = next.replace(builtAt, new Date(Date.parse(builtAt) - 60000).toISOString());
  await assert.rejects(version);
  await assert.rejects(update);
  bundle = next;
  await assert.rejects(update);
  assert.equal(uploads, 1);
  bundle = next.replace(builtAt, new Date(Date.parse(builtAt) + 60000).toISOString());
  assert.equal((await version()).latest, 'mf-build-123456abcdef');
  assert.equal((await update()).buildId, 'mf-build-123456abcdef');
  assert.equal(uploads, 2);
  assert.ok(fallback >= 7);
  console.log('Local release checks passed', build);
} finally {
  await mf.dispose();
}
