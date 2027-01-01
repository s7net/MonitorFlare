// Run with node tests/release.mjs /path/to/wrangler-dry-run/index.js
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createECDH, createHash, createHmac, createDecipheriv, randomBytes, createPublicKey, verify } from 'node:crypto';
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
const pushes = [];
let pushStatus = 201;
const secret = process.argv.includes('--legacy') ? '' : 'test-worker-secret';
const options = {
  modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
  d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: 'local-test-only', CF_API_TOKEN: secret },
  async outboundService(request) {
    const { hostname, pathname } = new URL(request.url);
    if (hostname === 'push.example' || hostname === 'fcm.googleapis.com') {
      pushes.push({ host: hostname, auth: request.headers.get('authorization'), encoding: request.headers.get('content-encoding'), body: new Uint8Array(await request.arrayBuffer()) });
      return new Response('', { status: pushStatus });
    }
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
};
const mf = new Miniflare(options);
try {
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter(n => n.endsWith('.sql')).sort()) {
    const sql = readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '');
    for (const stmt of sql.split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO settings VALUES ('status_language','fa')").run();
  await db.prepare("INSERT INTO settings VALUES ('admin_panel_path','/hidden-panel')").run();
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
  // The panel's address is not on public pages, only on its own.
  for (const path of ['/', '/uptime', '/incidents', '/monitoring/s', '/incidents/' + crypto.randomUUID()]) {
    assert.ok(!(await (await fetch(path)).text()).includes('hidden-panel'), path);
  }
  assert.ok((await (await fetch('/hidden-panel/login')).text()).includes('"adminPath":"/hidden-panel"'));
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
  assert.ok((await json('/services?summary=1'))[0].lastCheckedAt, 'summary carries the last check time');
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
  {
    // An unsalted hash from the installer still signs in, and is replaced by a salted one.
    const stored = () => db.prepare("SELECT value FROM settings WHERE key='admin_password_hash'").first('value');
    const signIn = password => json('/auth/login', { method: 'POST', headers, body: JSON.stringify({ username: 'admin', password }) });
    const legacy = createHash('sha256').update('monitorflare:local-test-only').digest('hex');
    await db.prepare("INSERT OR REPLACE INTO settings VALUES ('admin_password_hash',?)").bind(legacy).run();
    await assert.rejects(signIn('wrong'));
    assert.equal(await stored(), legacy);
    assert.ok((await signIn('local-test-only')).token);
    const salted = await stored();
    assert.match(salted, /^pbkdf2\$20000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    await assert.rejects(signIn('wrong'));
    assert.ok((await signIn('local-test-only')).token);
    assert.equal(await stored(), salted);
  }
  const post = (path, data) => json(path, { method: 'POST', headers, body: JSON.stringify(data) });
  {
    // Browser push: subscribe a fake browser, send a test, then decrypt what the push service got (RFC 8291).
    const ua = createECDH('prime256v1'); ua.generateKeys();
    const authSecret = randomBytes(16);
    const b64u = b => Buffer.from(b).toString('base64url');
    await db.prepare("INSERT OR REPLACE INTO settings VALUES ('brand_name_fa','Push Brand')").run();
    const { publicKey } = await json('/push/key', { headers });
    assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
    assert.equal((await json('/push/key', { headers })).publicKey, publicKey, 'VAPID key is stable');
    await assert.rejects(post('/push/subscribe', { subscription: { endpoint: 'http://push.example/x', keys: { p256dh: 'a', auth: 'b' } } }));
    const subscription = { endpoint: 'https://push.example/sub/1', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) } };
    const { notification } = await post('/push/subscribe', { subscription, label: 'Test browser' });
    assert.equal((await post('/push/subscribe', { subscription })).notification.id, notification.id, 'one row per browser');
    assert.equal((await post('/notifications/' + notification.id + '/test', {})).success, true);
    const sent = pushes.at(-1);
    assert.equal(sent.encoding, 'aes128gcm');
    const [, jwt, k] = sent.auth.match(/^vapid t=([^,]+), k=(.+)$/);
    assert.equal(k, publicKey);
    const [h, c, sig] = jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://push.example');
    const pub = Buffer.from(publicKey, 'base64url');
    const vapidKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: 'jwk' });
    assert.ok(verify('sha256', Buffer.from(h + '.' + c), { key: vapidKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'VAPID signature');
    const body = Buffer.from(sent.body);
    const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen);
    const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
    const prkKey = hmac(authSecret, ua.computeSecret(asPublic));
    const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const record = body.subarray(21 + idlen);
    const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(record.subarray(-16));
    const plain = Buffer.concat([decipher.update(record.subarray(0, -16)), decipher.final()]);
    assert.equal(plain.at(-1), 2);
    const pushed = JSON.parse(plain.subarray(0, -1).toString());
    assert.match(pushed.body, /اعلان آزمایشی/);
    assert.equal(pushed.title, 'Push Brand', 'pushes carry the brand name');
    // Push services refuse more than 4096 bytes: an uploaded logo goes as an address and a long text is cut.
    await db.prepare("INSERT OR REPLACE INTO settings VALUES ('brand_logo_url', ?)").bind('data:image/png;base64,' + 'A'.repeat(60_000)).run();
    await post('/notifications/' + notification.id + '/test', {});
    assert.ok(pushes.at(-1).body.length < 1000, 'uploaded logo is not in the push');
    await db.prepare("DELETE FROM settings WHERE key = 'brand_logo_url'").run();
    // A browser that unsubscribed answers 410: the test reports it.
    pushStatus = 410;
    await assert.rejects(post('/notifications/' + notification.id + '/test', {}));
    pushStatus = 201;
    await json('/notifications/' + notification.id, { method: 'DELETE', headers });

    // Visitors: public subscribe, push on a new announcement and on its updates, forget a 410 browser.
    const visitor = { endpoint: 'https://fcm.googleapis.com/fcm/send/visitor-1', keys: subscription.keys };
    const anon = (path, method, data) => json(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    assert.equal((await json('/push/public-key')).publicKey, publicKey);
    await assert.rejects(anon('/push/visitors', 'POST', { subscription: { ...visitor, endpoint: 'https://evil.example/x' } }));
    assert.equal((await anon('/push/visitors', 'POST', { subscription: visitor })).success, true);
    const toVisitors = () => pushes.filter(p => p.host === 'fcm.googleapis.com').length;
    const { incident } = await post('/incidents', { title: 'سرور کند است. '.repeat(400), message: 'Database is slow', type: 'incident', status: 'investigating', isActive: false });
    assert.equal(toVisitors(), 1, 'new announcement pushed');
    assert.ok(pushes.at(-1).body.length > 3000 && pushes.at(-1).body.length < 4096, 'a long announcement is cut to fit');
    await post('/incidents/' + incident.id + '/updates', { status: 'resolved', message: 'Fixed' });
    assert.equal(toVisitors(), 2, 'announcement update pushed');
    pushStatus = 410;
    await post('/incidents/' + incident.id + '/updates', { status: 'resolved', message: 'Fixed again' });
    pushStatus = 201;
    await post('/incidents/' + incident.id + '/updates', { status: 'resolved', message: 'Quiet' });
    assert.equal(toVisitors(), 3, 'unsubscribed browser removed');
    await json('/incidents/' + incident.id, { method: 'DELETE', headers });
  }
  // Miniflare's HTTP mock intercepts socket connections. Use a separate local runtime.
  const local = new Miniflare({ ...options, outboundService: undefined });
  try {
    const localDb = await local.getD1Database('DB');
    for (const name of readdirSync('migrations').filter(n => n.endsWith('.sql')).sort()) {
      const sql = readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '');
      for (const stmt of sql.split(';')) if (stmt.trim()) await localDb.prepare(stmt).run();
    }
    const json = async (path, init) => (await local.dispatchFetch('http://localhost/api' + path, init)).json();
    const headers = { 'Content-Type': 'application/json' };
    const post = (path, data) => json(path, { method: 'POST', headers, body: JSON.stringify(data) });
    headers.cookie = 'auth=' + (await post('/auth/login', { username: 'admin', password: 'local-test-only' })).token;
    const server = createServer(socket => socket.end());
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const tcp = { name: 'Local TCP', checkType: 'tcp', url: '127.0.0.1:' + server.address().port, timeout: 1500 };
    try {
      const test = await post('/admin/test-check', tcp);
      assert.equal(test.isHealthy, true, JSON.stringify(test));
      assert.equal(test.region, 'TCP');
      assert.ok(test.responseTime >= 0);
      const { service } = await post('/services', tcp);
      assert.equal((await json('/services/' + service.id + '/checks')).slots[0].healthy, 1);
      await json('/services/' + service.id, { method: 'DELETE', headers });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
    assert.equal((await post('/admin/test-check', tcp)).isHealthy, false);
  } finally {
    await local.dispose();
  }
  for (const url of ['example.com', 'example.com:0', 'example.com:65536', 'example.com:25', 'https://example.com:443']) {
    await assert.rejects(post('/admin/test-check', { checkType: 'tcp', url }));
  }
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
  assert.equal(saved.cfApiToken, undefined);
  assert.equal(saved.cfApiTokenEnd, secret ? '' : 'fake');
  {
    // Deleting a service removes its logo and flag and leaves the others.
    const { service } = await post('/services', { name: 'Logo', url: 'https://example.com/x', checkType: 'heartbeat' });
    await json('/admin/settings', { method: 'PUT', headers, body: JSON.stringify({ serviceAppearance: { ...serviceAppearance, [service.id]: { country: 'IR' } } }) });
    await json('/services/' + service.id, { method: 'DELETE', headers });
    assert.deepEqual((await json('/settings')).serviceAppearance, serviceAppearance);
  }
  if (secret) {
    assert.equal(saved.cfApiToken, undefined);
    assert.equal(await db.prepare("SELECT value FROM settings WHERE key='cf_api_token'").first(), null);
    assert.ok(!JSON.stringify(await json('/admin/backup', { headers })).includes(secret));
    assert.ok(!JSON.stringify(saved).includes(secret));
  }
  {
    // Telegram tokens stay on the server, and an edit that leaves the token empty keeps it.
    const token = '123456:telegram-secret-wxyz';
    const config = async id => JSON.parse(await db.prepare('SELECT config FROM notifications WHERE id=?').bind(id).first('config'));
    const { notification: { id, config: shown } } = await post('/notifications', { type: 'telegram', config: { botToken: token, chatId: '1' } });
    assert.deepEqual(shown, { chatId: '1', botTokenEnd: 'wxyz' });
    const patch = data => json('/notifications/' + id, { method: 'PATCH', headers, body: JSON.stringify(data) });
    assert.ok(!JSON.stringify(await json('/notifications', { headers })).includes(token));
    await patch({ config: { chatId: '2' } });
    assert.deepEqual(await config(id), { chatId: '2', botToken: token });
    await patch({ enabled: false });
    assert.equal((await config(id)).botToken, token);
    await patch({ config: { chatId: '2', botToken: 'new-token' } });
    assert.equal((await config(id)).botToken, 'new-token');
    await json('/notifications/' + id, { method: 'DELETE', headers });
    const put = data => json('/admin/settings', { method: 'PUT', headers, body: JSON.stringify(data) });
    const { settings } = await put({ autoBackupBotToken: token });
    assert.equal(settings.autoBackupBotToken, undefined);
    assert.equal(settings.autoBackupBotTokenEnd, 'wxyz');
    await put({ autoBackupChatId: '' });
    assert.ok(JSON.stringify(await json('/admin/backup', { headers })).includes(token), 'a backup can restore the token');
    assert.equal((await put({ autoBackupBotToken: '' })).settings.autoBackupBotTokenEnd, '');
  }
  {
    // Authenticator: each setup gets a new secret, nothing names another site, and turning it off forgets the secret.
    const totp = secret => {
      const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
      const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
      const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))).update(counter).digest();
      return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
    };
    const from = ip => (path, data) => fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(data) });
    const good = { username: 'admin', password: 'local-test-only' };
    const first = await json('/admin/2fa/setup', { headers });
    const setup = await json('/admin/2fa/setup', { headers });
    assert.match(setup.secret, /^[A-Z2-7]{32}$/);
    assert.notEqual(setup.secret, first.secret);
    assert.ok(!JSON.stringify(setup).includes('http'));
    await post('/admin/2fa/enable', { secret: setup.secret, code: totp(setup.secret) });
    await assert.rejects(json('/admin/2fa/setup', { headers }));
    await assert.rejects(post('/admin/2fa/enable', { secret: first.secret, code: totp(first.secret) }));
    // Two mistyped codes and then the right one still sign in.
    const user = from('198.51.100.7');
    for (const code of ['bad', 'bad', totp(setup.secret)]) {
      const { preAuthToken } = await (await user('/auth/login', good)).json();
      assert.equal((await user('/auth/verify-2fa', { preAuthToken, code })).status, code === 'bad' ? 401 : 200);
    }
    await post('/admin/2fa/disable', { code: totp(setup.secret) });
    assert.equal(await db.prepare("SELECT value FROM settings WHERE key='totp_secret'").first('value'), '');
    // Guesses sent at the same time are limited too, across one IPv6 /64, and other addresses still get in.
    const guess = n => from('2001:db8:0:1::' + n)('/auth/login', { username: 'admin', password: 'wrong' });
    const codes = (await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(guess))).map(r => r.status);
    assert.equal(codes.filter(c => c === 401).length, 5, codes.join());
    assert.equal((await from('2001:db8:0:1:9::1')('/auth/login', good)).status, 429);
    assert.equal((await from('2001:db8:0:2::1')('/auth/login', good)).status, 200);
    await db.prepare("UPDATE settings SET value=json_set(value,'$.until',1) WHERE key GLOB 'login-fail:*'").run();
    assert.equal((await from('2001:db8:0:1::1')('/auth/login', good)).status, 200);
    assert.equal(await db.prepare("SELECT count(*) AS n FROM settings WHERE key GLOB 'login-fail:*'").first('n'), 0);
  }
  {
    // Visitors do not see the keyword or the expected DNS value in errors; the panel does.
    const { service: { id } } = await post('/services', { name: 'Private', url: 'https://private.example', checkType: 'heartbeat', showUrl: true });
    await db.batch(['Keyword "old "secret" word" not found in response body', 'TXT record does not match "secret" (got a, b)'].map((error, i) =>
      db.prepare("INSERT INTO check_failures(service_id,timestamp,id,response_time,error) VALUES (?,unixepoch(),?,0,?)").bind(id, 'e' + i, error)));
    const errors = async init => (await json('/services/' + id + '/checks', init)).failures.map(f => f.error).filter(e => !e.startsWith('Heartbeat')).sort();
    assert.deepEqual(await errors(), ['Expected text not found in response body', 'TXT record does not match the expected value']);
    assert.equal((await errors({ headers })).filter(e => e.includes('secret')).length, 2);
    await json('/services/' + id, { method: 'DELETE', headers });
    // A scheduled announcement is only in the panel until it starts.
    const { incident } = await post('/incidents', { title: 'Planned work', message: 'x', isActive: true, startAt: new Date(Date.now() + 3600e3) });
    const shown = async () => [(await json('/incidents')).length, (await (await fetch('/incidents.rss')).text()).includes('Planned work')];
    assert.deepEqual(await shown(), [0, false]);
    assert.equal((await json('/admin/incidents', { headers })).length, 1);
    await json('/incidents/' + incident.id, { method: 'PUT', headers, body: JSON.stringify({ startAt: new Date() }) });
    assert.deepEqual(await shown(), [1, true]);
    await json('/incidents/' + incident.id, { method: 'DELETE', headers });
  }
  {
    // A D1 error while signing in must never skip the second step. x-fail makes the n-th settings read fail.
    const flaky = new Miniflare({ ...options, modules: [{ type: 'ESModule', path: 'main.js', contents: `import app from './app.js';
      export default { fetch(request, env) {
        const fail = Number(request.headers.get('x-fail')); let reads = 0;
        const DB = new Proxy(env.DB, { get: (db, key) => key !== 'prepare' ? db[key].bind(db) : (sql) => {
          if (/^select "key", "value" from "settings"/i.test(sql) && ++reads === fail) throw new Error('D1_ERROR');
          return db.prepare(sql);
        } });
        return app.fetch(request, { ...env, DB });
      } };` }, { type: 'ESModule', path: 'app.js', contents: script }] });
    try {
      const flakyDb = await flaky.getD1Database('DB');
      await flakyDb.prepare('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
      await flakyDb.prepare("INSERT INTO settings VALUES ('totp_enabled','true'), ('totp_secret','JBSWY3DPEHPK3PXP')").run();
      const signIn = async fail => {
        const res = await flaky.dispatchFetch('http://localhost/api/auth/login', { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-fail': String(fail) }, body: JSON.stringify({ username: 'admin', password: 'local-test-only' }) });
        return [res.status, await res.text()];
      };
      for (const fail of [1, 2]) {
        const [status, body] = await signIn(fail);
        assert.equal(status, 500, body);
        assert.ok(!body.includes('"token"'));
      }
      const [status, body] = await signIn(0);
      assert.equal(status, 200, body);
      assert.ok(JSON.parse(body).requires2FA);
    } finally {
      await flaky.dispose();
    }
  }
  const historyPath = '/admin/monitoring/s/history/';
  assert.equal((await fetch('/api' + historyPath + 'all', { method: 'DELETE' })).status, 401);
  // The first request moved health_checks into check_slots and check_failures.
  assert.equal(await db.prepare("SELECT name FROM sqlite_master WHERE name='health_checks'").first(), null);
  const now = Math.floor(Date.now() / 1000);
  for (const [id, code, error, at] of [['target', 429, 'Expected status 200, got 429', now + 1],
    ['limit', null, 'Too many subrequests by single Worker invocation.', now + 3], ['quota', 429, 'Globalping API error: 429 {}', now + 2]]) {
    await db.batch([
      db.prepare("INSERT INTO check_failures(service_id,timestamp,id,response_time,status_code,error) VALUES ('s',?,?,0,?,?)").bind(at, id, code, error),
      db.prepare(`INSERT INTO check_slots(service_id,slot,total,down) VALUES ('s',?,1,1)
        ON CONFLICT DO UPDATE SET total = total + 1, down = down + 1`).bind(Math.floor(at / 900)),
    ]);
  }
  assert.equal((await json(historyPath + 'quota', { method: 'DELETE', headers })).removed, 2);
  const checksOf = async id => json('/services/' + id + '/checks', { headers });
  const totalOf = history => history.slots.reduce((n, slot) => n + slot.total, 0);
  assert.equal((await checksOf('s')).failures[0].id, 'target');
  assert.equal(totalOf(await checksOf('s')), 4);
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
  const historyCount = async () => totalOf(await checksOf(service.id));
  const beforePause = await historyCount();
  await pause(true);
  assert.equal((await json('/services', { headers })).find(s => s.id === service.id).paused, true);
  assert.ok(!(await json('/services?summary=1')).some(s => s.id === service.id));
  assert.equal((await json('/heartbeat/' + service.heartbeatToken)).paused, true);
  assert.equal(await historyCount(), beforePause);
  // Visitors get nothing about a paused service.
  const visible = async () => [(await fetch('/api/services/' + service.id + '/checks')).status, (await fetch('/api/services/' + service.id + '/hourly')).status,
    (await json('/uptime?days=1')).rows.some(r => r.service === service.id)];
  assert.deepEqual(await visible(), [404, 404, false]);
  await pause(false);
  assert.deepEqual(await visible(), [200, 200, true]);
  assert.equal((await json('/services', { headers })).find(s => s.id === service.id).paused, false);
  assert.equal((await json('/services?summary=1')).find(s => s.id === service.id).displayUrl, undefined);
  assert.equal((await json('/services?summary=1')).find(s => s.id === 's').displayUrl, 'https://example.com');
  const clear = await json('/admin/monitoring/' + service.id + '/history/all', { method: 'DELETE', headers });
  assert.ok(beforePause > 0 && clear.removed > 0);
  assert.equal(await historyCount(), 0);
  assert.equal(totalOf(await checksOf('s')), 4);
  // Public answers are kept briefly, but a change through the API shows at once.
  const publicName = async () => (await (await fetch('/api/settings')).json()).brandName;
  await put('/admin/settings', { brandName: 'Cache A' });
  assert.equal(await publicName(), 'Cache A');
  await put('/admin/settings', { brandName: 'Cache B' });
  assert.equal(await publicName(), 'Cache B');
  const live = await (await fetch('/api/live')).json();
  assert.deepEqual(live.services, await (await fetch('/api/services?summary=1')).json());
  assert.ok(Array.isArray(live.incidents) && Array.isArray(live.maintenance));
  // Checks the cron buffered show at once, and move into check_slots (once) before a history clear.
  const slotNow = Math.floor(Date.now() / 900000);
  await db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('check_buffer',?)")
    .bind(JSON.stringify({ [`s|${slotNow}`]: [3, 2, 1, 200, 2, 'healthy', 90, Math.floor(Date.now() / 1000)] })).run();
  assert.equal(totalOf(await checksOf('s')), 7);
  await json('/admin/monitoring/s/history/quota', { method: 'DELETE', headers });
  assert.equal((await db.prepare("SELECT value FROM settings WHERE key='check_buffer'").first()).value, '{}');
  // The 24-hour window is saved in one row; buffered checks are added to it, and moving them does not change the total.
  const savedDay = () => db.prepare("SELECT value FROM settings WHERE key='cache:uptime:1'").first();
  const dayTotal = async () => (await (await fetch('/api/uptime?days=1&fresh=' + Math.random())).json()).rows
    .filter(r => r.service === 's').reduce((n, r) => n + r.total, 0);
  assert.equal(await savedDay(), null);
  const before = await dayTotal();
  assert.ok(await savedDay());
  await db.prepare("UPDATE settings SET value=? WHERE key='check_buffer'")
    .bind(JSON.stringify({ [`s|${slotNow}`]: [2, 2, 0, 80, 2, 'healthy', 40, Math.floor(Date.now() / 1000)] })).run();
  assert.equal(await dayTotal(), before + 2);
  await json('/admin/monitoring/s/history/quota', { method: 'DELETE', headers });
  assert.equal(await savedDay(), null);
  assert.equal(await dayTotal(), before + 2);
  await db.prepare("UPDATE check_slots SET total=total-2, healthy=healthy-2 WHERE service_id='s' AND slot=?").bind(slotNow).run();
  assert.equal(totalOf(await checksOf('s')), 7);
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
  // Dragging a service into another group moves it there, in the dropped position.
  await assert.rejects(put('/admin/service-order', { group: 'Jobs', order: ['b', service.id], moved: 'b' }));
  await put('/admin/service-order', { group: 'Legacy', order: ['b', 's'], moved: 'b' });
  assert.equal(await groupOf('b'), 'Legacy');
  await put('/admin/service-order', { group: 'Jobs', order: ['b', service.id], moved: 'b' });
  assert.equal(await groupOf('b'), 'Jobs');
  await group(null, 'Region');
  assert.deepEqual(await pathOf(service.id), ['Parent', 'Jobs']);
  await group(null, 'Parent');
  assert.deepEqual(await pathOf(service.id), ['Jobs']);
  await group(null, 'Jobs');
  assert.equal(await groupOf(service.id), null);
  assert.equal(await groupOf('s'), 'Legacy');
  await group(null, 'Legacy');
  assert.equal(totalOf(await checksOf('s')), 7);
  // Announcements: pinned ones are public with a timeline; resolving ends them, unpinning moves them to history.
  const anyService = (await json('/services'))[0];
  const { incident } = await post('/incidents', { title: 'API errors', message: 'Looking into it', isActive: true, status: 'identified', serviceIds: [anyService.id, 'missing'] });
  assert.equal((await json('/incidents'))[0].status, 'identified');
  assert.deepEqual((await json('/incidents'))[0].affected.map(a => a.id), [anyService.id]);
  await assert.rejects(post('/incidents/' + incident.id + '/updates', { status: 'done', message: 'x' }));
  for (const status of ['outage', 'disrupted', 'degraded', 'fixing', 'maintenance']) {
    const { incident: made } = await post('/incidents', { title: 'Stage ' + status, message: 'x', isActive: false, status });
    const saved = await json('/incidents/' + made.id);
    assert.deepEqual([saved.status, saved.endAt], [status, null]);
    await json('/incidents/' + made.id, { method: 'DELETE', headers });
  }
  await post('/incidents/' + incident.id + '/updates', { status: 'resolved', message: 'Fixed' });
  const page = await json('/incidents/' + incident.id);
  // Links name an update by the start of its id.
  assert.equal(new Set(page.updates.map((u) => u.id.slice(0, 8))).size, page.updates.length);
  assert.deepEqual(page.updates.map(u => u.status), ['identified', 'resolved']);
  assert.ok(page.endAt);
  // Correcting the latest update to "partially resolved" rewrites it and reopens the incident.
  await put('/incidents/' + incident.id + '/updates/' + page.updates[1].id, { status: 'partial', message: 'Half fixed' });
  const edited = await json('/incidents/' + incident.id);
  assert.deepEqual(edited.updates.map(u => [u.status, u.message]), [['identified', 'Looking into it'], ['partial', 'Half fixed']]);
  assert.equal(edited.endAt, null);
  await assert.rejects(put('/incidents/' + incident.id + '/updates/missing', { status: 'partial', message: 'x' }));
  await put('/incidents/' + incident.id, { isActive: false });
  assert.deepEqual(await json('/incidents'), []);
  assert.equal((await json('/incidents/history'))[0].id, incident.id);
  assert.equal((await fetch('/incidents/' + incident.id)).status, 200);
  await json('/incidents/' + incident.id, { method: 'DELETE', headers });
  assert.equal((await fetch('/api/incidents/' + incident.id)).status, 404);
  // Every page has the same icon: the built-in mark, an uploaded image, or an address. SVG data is never served.
  for (const page of ['/', '/uptime', '/hidden-panel/login']) assert.ok((await (await fetch(page)).text()).includes('<link rel="icon" href="/favicon.ico" />'));
  const icon = async (brandLogoUrl) => {
    await db.prepare("INSERT OR REPLACE INTO settings VALUES ('brand_logo_url', ?)").bind(brandLogoUrl).run();
    return fetch('/favicon.ico', { redirect: 'manual' });
  };
  assert.equal((await icon('data:image/png;base64,iVBORw==')).headers.get('content-type'), 'image/png');
  assert.equal((await icon('https://example.com/logo.png')).headers.get('location'), 'https://example.com/logo.png');
  assert.ok((await (await icon('data:image/svg+xml;base64,PHN2Zy8+')).text()).includes('viewBox="0 0 32 32"'));
  await db.prepare("DELETE FROM settings WHERE key = 'brand_logo_url'").run();
  // Unknown addresses: a page for browsers, plain text for the rest, and /admin looks like any other.
  const missing = async (path, accept) => {
    const r = await fetch(path, { headers: { accept } });
    return [r.status, await r.text()];
  };
  const [status, page404] = await missing('/nothing-here', 'text/html,*/*');
  assert.equal(status, 404);
  assert.ok(page404.includes('"view":"notfound"') && !page404.includes('hidden-panel'));
  for (const path of ['/admin', '/admin/login', '/incidents/x', '/monitoring/%ZZ']) assert.deepEqual(await missing(path, 'text/html'), [404, page404], path);
  for (const [path, accept] of [['/nothing-here', '*/*'], ['/api/nothing', 'text/html']]) assert.deepEqual(await missing(path, accept), [404, '404 Not Found']);
  // Page files are cached for good only under their own build's version.
  const ui = (await (await fetch('/')).text()).match(/public\.css\?v=(\w+)/)[1];
  for (const file of ['app.js', 'app.css', 'public.js', 'public.css']) {
    const own = await fetch('/_app/' + file + '?v=' + ui);
    assert.ok(own.headers.get('cache-control').includes('immutable'));
    assert.equal(own.headers.get('x-mf-ui'), ui);
    assert.ok((await own.text()).includes(ui));
    assert.equal((await fetch('/_app/' + file + '?v=newer')).headers.get('cache-control'), 'no-store');
  }
  // The font comes from the Worker itself, and no page needs another site to draw its text.
  const home = await (await fetch('/')).text();
  const fontFiles = [...home.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
  assert.equal(fontFiles.length, 2);
  for (const file of fontFiles) {
    const font = await fetch(file);
    assert.ok(file.startsWith('/_app/') && font.headers.get('cache-control').includes('immutable'));
    assert.equal(Buffer.from(await font.arrayBuffer()).toString('latin1', 0, 4), 'wOF2');
  }
  // Visitors never download the panel, and the sign-in page is never built from the visitors' files.
  for (const [path, own, other] of [['/', 'public', 'app'], ['/nothing-here', 'public', 'app'], ['/hidden-panel/login', 'app', 'public']]) {
    const html = await (await fetch(path, { headers: { accept: 'text/html' } })).text();
    assert.ok(html.includes(`/_app/${own}.js?v=${ui}`) && !html.includes(`/_app/${other}.`), path);
  }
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
