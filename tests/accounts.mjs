// Admin accounts, one-time password links and access levels. Run with node tests/accounts.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { generatePassword, isStrongPassword } from '../src/shared/password-rules.ts';
import { Miniflare } from 'miniflare';

const PANEL = '/hidden-panel';
const PASSWORD = 'local-test-only';
const mf = new Miniflare({
  modules: [{ type: 'ESModule', path: 'index.js', contents: readFileSync(process.argv[2], 'utf8') }],
  compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
  d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: PASSWORD },
});

try {
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    const sql = readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '');
    for (const stmt of sql.split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  await db.prepare("INSERT INTO settings VALUES ('admin_panel_path', ?)").bind(PANEL).run();
  await db.prepare(`INSERT INTO services(id,name,url,headers,heartbeat_token,created_at)
    VALUES ('s','Website','https://example.com','{"Authorization":"secret-header"}','secret-token',unixepoch())`).run();

  const call = (path, { cookie, method = 'GET', json, ...rest } = {}) => mf.dispatchFetch('http://localhost' + path, {
    method, redirect: 'manual', ...rest,
    headers: { ...(cookie ? { cookie } : {}), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const login = await (await call('/api/auth/login', { method: 'POST', json: { username: 'admin', password: PASSWORD } })).json();
  const owner = 'auth=' + login.token;
  const ok = async (response) => { assert.equal(response.status, 200, await response.clone().text()); return response.json(); };
  const accounts = async () => (await ok(await call('/api/admin/accounts', { cookie: owner }))).accounts;

  // What the earlier OAuth release stored is removed, its secret included.
  await db.batch([
    db.prepare("INSERT INTO settings VALUES ('oauth-clients', '{\"github\":{\"clientSecret\":\"x\"}}')"),
    db.prepare("INSERT INTO settings VALUES ('admin-account:old', '{\"id\":\"old\",\"provider\":\"github\",\"login\":\"mona\",\"role\":\"admin\",\"createdAt\":\"2026\"}')"),
  ]);
  assert.deepEqual(await accounts(), []);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM settings WHERE key = 'oauth-clients' OR key GLOB 'admin-account:*'").first()).n, 0);

  const made = Array.from({ length: 2000 }, () => generatePassword('mona'));
  assert.ok(new Set(made).size === 2000 && made.every((p) => p.length === 16 && isStrongPassword(p, 'mona')));

  let ip = 0;
  const signIn = (username, password, from = '10.0.0.' + ++ip) => mf.dispatchFetch('http://localhost/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': from }, body: JSON.stringify({ username, password }) });
  const add = (json) => call('/api/admin/accounts', { cookie: owner, method: 'POST', json: { password: PASSWORD, ...json } });
  const open = (json) => call('/api/auth/set-password', { method: 'POST', json });

  // Adding needs the password, a free username and a level below the owner's.
  assert.equal((await add({ username: 'mona', role: 'viewer', password: 'wrong' })).status, 403);
  for (const bad of [{ role: 'owner' }, { username: 'a b' }, { username: 'ab' }, { username: 'Admin' }, { username: 'x'.repeat(33) }, { username: undefined }]) {
    assert.equal((await add({ username: 'mona', role: 'viewer', ...bad })).status, 400, JSON.stringify(bad));
  }
  const { code } = await ok(await add({ username: ' Mona ', role: 'viewer' }));
  assert.equal((await add({ username: 'mona', role: 'admin' })).status, 400);
  // Only a hash of the link is kept, and neither it nor a password hash reaches the panel.
  const [monaId, token] = code.split('.');
  assert.ok(token.length === 64 && !JSON.stringify((await db.prepare('SELECT value FROM settings').all()).results).includes(token));
  assert.ok(!/hash"/i.test(await (await call('/api/admin/accounts', { cookie: owner })).text()));

  // Before a password is chosen nothing signs in, the owner's password included.
  for (const guess of ['', 'undefined', PASSWORD]) assert.equal((await signIn('mona', guess)).status, 401);
  // Looking at the link does not use it up; a wrong or short attempt does not either.
  assert.deepEqual(await ok(await open({ code })), { username: 'mona' });
  for (const bad of [undefined, '', monaId, monaId + '.', monaId + '.' + '0'.repeat(64), 'none.' + token, { a: 1 }]) assert.equal((await open({ code: bad, password: 'First-Pass-41!' })).status, 410);
  for (const bad of ['Sh0rt-pw!', 'Aa1!bcdefg' + 'x'.repeat(191), 'no-capitals-1!', 'NO-SMALL-1!', 'No-Digits-Here!', 'NoSymbols123', 'My-MONA-pass-1!', 'Aa1!Aa1!Aa1!', 12345678, null]) assert.equal((await open({ code, password: bad })).status, 400);
  // Two people at once: exactly one gets in. After that the link is dead.
  const race = await Promise.all([open({ code, password: 'First-Pass-41!' }), open({ code, password: 'First-Pass-41!' })]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 410]);
  const first = await race.find((r) => r.status === 200).json();
  assert.equal(first.adminPath, PANEL);
  assert.equal((await open({ code })).status, 410);
  assert.equal((await open({ code, password: 'Other-Pass-43!' })).status, 410);

  // Signing in: any capitals in the name, never with the owner's password or the other way round.
  assert.equal((await signIn('mona', PASSWORD)).status, 401);
  assert.equal((await signIn('admin', 'First-Pass-41!')).status, 401);
  assert.equal((await signIn('nobody', PASSWORD)).status, 401);
  let viewer = 'auth=' + (await ok(await signIn('Mona', 'First-Pass-41!'))).token;
  assert.match(await (await call(PANEL, { cookie: viewer })).text(), /"me":\{"role":"viewer","name":"mona","since":"\d{4}-[^"]+Z"\}/);
  // The owner's date is the first migration's; without that table the panel still opens.
  assert.match(await (await call(PANEL, { cookie: owner })).text(), /"me":\{"role":"owner","name":"admin"\}/);
  await db.batch([db.prepare('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT, applied_at TIMESTAMP)'), db.prepare("INSERT INTO d1_migrations VALUES (1, 'a', '2026-02-03 04:05:06'), (2, 'b', '2026-05-01 00:00:00')")]);
  assert.match(await (await call(PANEL, { cookie: owner })).text(), /"name":"admin","since":"2026-02-03T04:05:06Z"\}/);
  // Signing in with one's own account does not reset the limit on guessing the owner's password.
  for (let i = 0; i < 5; i++) { await signIn('admin', 'guess' + i, '10.1.1.1'); if (i < 4) await ok(await signIn('mona', 'First-Pass-41!', '10.1.1.1')); }
  assert.equal((await signIn('admin', PASSWORD, '10.1.1.1')).status, 429);

  // A new link: needs the password, replaces the link before it, expires after an hour.
  const renew = (json) => call(`/api/admin/accounts/${monaId}/link`, { cookie: owner, method: 'POST', json });
  assert.equal((await renew({ password: 'wrong' })).status, 403);
  assert.equal((await call('/api/admin/accounts/none/link', { cookie: owner, method: 'POST', json: { password: PASSWORD } })).status, 404);
  const older = (await ok(await renew({ password: PASSWORD }))).code;
  const newer = (await ok(await renew({ password: PASSWORD }))).code;
  assert.equal((await open({ code: older })).status, 410);
  const { linkExpiresAt } = (await accounts())[0];
  assert.ok(Math.abs(linkExpiresAt - Date.now() - 3_600_000) < 20_000);
  await db.prepare("UPDATE settings SET value = json_set(value, '$.link.expiresAt', ?) WHERE key = ?").bind(Date.now() - 1, 'admin-account:' + monaId).run();
  assert.equal((await open({ code: newer, password: 'Late-Pass-44!' })).status, 410);
  // The new password signs out the sessions opened with the old one.
  const last = (await ok(await renew({ password: PASSWORD }))).code;
  assert.equal((await call(PANEL, { cookie: viewer })).status, 200);
  await new Promise((r) => setTimeout(r, 1100));
  const changed = await ok(await open({ code: last, password: 'Second-Pass-42!' }));
  assert.equal((await call('/api/admin/settings', { cookie: viewer })).status, 401);
  assert.equal((await signIn('mona', 'First-Pass-41!')).status, 401);
  viewer = 'auth=' + changed.token;
  assert.equal((await call('/api/admin/settings', { cookie: viewer })).status, 200);

  const create = async (username, role) => 'auth=' + (await ok(await open({ code: (await ok(await add({ username, role }))).code, password: 'Common-Pass-46!' }))).token;
  const editor = await create('eddy', 'editor');
  const admin = await create('manager', 'admin');

  // An account changes its own password: the owner's does not count as the current one, an open link dies, and nobody else is signed out.
  const own = (cookie, currentPassword, newPassword) => call('/api/admin/password', { cookie, method: 'POST', json: { currentPassword, newPassword } });
  const unused = (await ok(await renew({ password: PASSWORD }))).code;
  for (const wrong of [PASSWORD, 'Common-Pass-46!', '', null, 5]) assert.equal((await own(viewer, wrong, 'Third-Pass-48!')).status, 403);
  for (const bad of ['weak', 'My-Mona-Pass-1!', 'Second-Pass-42!', undefined]) assert.equal((await own(viewer, 'Second-Pass-42!', bad)).status, 400);
  assert.equal((await open({ code: unused })).status, 200);
  await new Promise((r) => setTimeout(r, 1100));
  const mine = 'auth=' + (await ok(await own(viewer, 'Second-Pass-42!', 'Third-Pass-48!'))).token;
  assert.equal((await open({ code: unused })).status, 410);
  assert.equal((await call('/api/admin/settings', { cookie: viewer })).status, 401);
  for (const cookie of [mine, editor, owner]) assert.equal((await call('/api/admin/settings', { cookie })).status, 200);
  assert.deepEqual([(await signIn('mona', 'Second-Pass-42!')).status, (await signIn('mona', 'Third-Pass-48!')).status, (await signIn('admin', PASSWORD)).status], [401, 200, 200]);
  viewer = mine;

  // Every route in the source, for every role. Public ones stay open; the rest need at least the role written here.
  const PUBLIC = new Set(['GET /settings', 'GET /version', 'GET /uptime', 'GET /services', 'GET /services/:id', 'GET /services/:id/hourly', 'GET /services/:id/checks',
    'GET /incidents', 'GET /incidents/history', 'GET /incidents/:id', 'GET /maintenance', 'GET /push/public-key', 'POST /push/visitors', 'DELETE /push/visitors',
    'POST /auth/login', 'POST /auth/verify-2fa', 'POST /auth/passkey', 'POST /auth/passkey/options', 'POST /auth/set-password', 'GET /auth/verify', 'ALL /heartbeat/:token', 'POST /node/report', 'POST /node/live']);
  const NEEDS = { viewer: ['POST /auth/renew', 'POST /admin/password', 'POST /admin/avatar', 'GET /admin/settings', 'GET /admin/incidents', 'GET /admin/maintenance', 'GET /admin/ssl', 'GET /admin/export/csv', 'GET /admin/agents', 'GET /admin/nodes', 'GET /admin/nodes/:id', 'GET /admin/nodes/:id/live'],
    editor: ['PUT /admin/agents', 'POST /admin/nodes', 'PUT /admin/nodes/:id', 'DELETE /admin/nodes/:id', 'POST /admin/nodes/:id/token', 'POST /services', 'PUT /services/:id', 'DELETE /services/:id', 'POST /admin/test-check', 'POST /admin/ssl/:id/check', 'PUT /admin/monitoring/:id',
      'DELETE /admin/monitoring/:id/history/:scope', 'PUT /admin/service-order', 'PUT /admin/groups', 'PUT /admin/maintenance', 'POST /incidents', 'PUT /incidents/:id',
      'DELETE /incidents/:id', 'POST /incidents/:id/updates', 'PUT /incidents/:id/updates/:updateId', 'PUT /admin/settings', 'POST /admin/settings'],
    admin: ['POST /admin/alert-test', 'DELETE /admin/alert-test', 'GET /notifications', 'POST /notifications', 'PATCH /notifications/:id', 'DELETE /notifications/:id', 'POST /notifications/test', 'POST /notifications/:id/test', 'GET /push/key', 'POST /push/subscribe'] };
  const routes = readdirSync('src/modules', { recursive: true }).filter((f) => /(routes|maintenance[/\\]index)\.ts$/.test(f) && !f.startsWith('ui')).flatMap((f) => {
    const text = readFileSync('src/modules/' + f, 'utf8');
    return [...text.matchAll(/^\s*\.(get|post|put|patch|delete|all)\('([^']+)'/gm)].map(([, m, p]) => {
      const push = f.startsWith('notifications') && /^\/(public-key|visitors)$/.test(p);
      return `${m.toUpperCase()} ${push ? '/push' : ''}${p}`;
    });
  });
  assert.ok(routes.length > 45, 'routes found: ' + routes.length);
  const rank = ['viewer', 'editor', 'admin', 'owner'];
  const message = 'Your account does not have access to this.';
  for (const route of routes) {
    if (PUBLIC.has(route)) continue;
    const needed = Object.keys(NEEDS).find((r) => NEEDS[r].includes(route)) ?? 'owner';
    const [method, pattern] = route.split(' ');
    const path = '/api' + pattern.replace(/:\w+/g, 'none');
    assert.equal((await call(path, { method, json: method === 'GET' ? undefined : {} })).status, 401, 'visitor ' + route);
    for (const [role, cookie] of [['viewer', viewer], ['editor', editor], ['admin', admin]]) {
      const response = await call(path, { cookie, method, json: method === 'GET' ? undefined : {} });
      const refused = response.status === 403 && (await response.text()).includes(message);
      assert.equal(refused, rank.indexOf(role) < rank.indexOf(needed), `${role} ${route}: ${response.status}`);
    }
  }
  // A custom account gets exactly the sections opened for it, at the level opened, and nothing of the others.
  const OPEN = {
    services: [['GET /admin/ssl', 'GET /admin/export/csv', 'GET /admin/agents', 'GET /admin/nodes', 'GET /admin/nodes/:id', 'GET /admin/nodes/:id/live'], ['PUT /admin/agents', 'POST /admin/nodes', 'PUT /admin/nodes/:id', 'DELETE /admin/nodes/:id', 'POST /admin/nodes/:id/token', 'POST /services', 'PUT /services/:id', 'DELETE /services/:id', 'POST /admin/test-check', 'POST /admin/ssl/:id/check',
      'PUT /admin/monitoring/:id', 'DELETE /admin/monitoring/:id/history/:scope', 'PUT /admin/service-order', 'PUT /admin/settings', 'POST /admin/settings']],
    groups: [[], ['PUT /admin/groups']],
    incidents: [['GET /admin/incidents'], ['POST /incidents', 'PUT /incidents/:id', 'DELETE /incidents/:id', 'POST /incidents/:id/updates', 'PUT /incidents/:id/updates/:updateId']],
    maintenance: [['GET /admin/maintenance'], ['PUT /admin/maintenance']],
    notifications: [['GET /notifications'], ['POST /notifications', 'PATCH /notifications/:id', 'DELETE /notifications/:id', 'POST /notifications/test', 'POST /notifications/:id/test', 'GET /push/key', 'POST /push/subscribe']],
    templates: [[], ['POST /admin/alert-test', 'DELETE /admin/alert-test', 'PUT /admin/settings', 'POST /admin/settings']],
    appearance: [[], ['PUT /admin/settings', 'POST /admin/settings']],
  };
  const FIELD = { services: 'checkInterval', templates: 'confirmDown', appearance: 'brandColor' };
  for (const bad of [undefined, null, 'x', [], {}, { services: 0 }, { services: 3 }, { services: '2' }, { services: true }, { groups: 1, services: -1 }]) assert.equal((await add({ username: 'custom', role: 'custom', access: bad })).status, 400, JSON.stringify(bad));
  const custom = 'auth=' + (await ok(await open({ code: (await ok(await add({ username: 'custom', role: 'custom', access: { services: 1, backup: 2 } }))).code, password: 'Common-Pass-46!' }))).token;
  const customId = (await accounts()).find((a) => a.username === 'custom').id;
  const setLevel = (json) => call('/api/admin/accounts/' + customId, { cookie: owner, method: 'PUT', json: { password: PASSWORD, ...json } });
  await db.prepare(`INSERT INTO notifications(id, type, config, enabled, created_at) VALUES ('hook', 'slack', '{"webhookUrl":"https://hooks.example.com/secret-hook"}', 1, unixepoch())`).run();
  for (const [area, [look, change]] of Object.entries(OPEN)) for (const level of [1, 2]) {
    await ok(await setLevel({ role: 'custom', access: { [area]: level } }));
    assert.ok((await (await call(PANEL, { cookie: custom })).text()).includes(`"${area}":${level}`));
    const opened = [...NEEDS.viewer.filter((r) => /renew|password|avatar|admin\/settings/.test(r)), ...look, ...(level === 2 ? change : [])];
    await Promise.all(routes.filter((r) => !PUBLIC.has(r)).map(async (route) => {
      const [method, pattern] = route.split(' ');
      const response = await call('/api' + pattern.replace(/:\w+/g, 'none'), { cookie: custom, method, json: method === 'GET' ? undefined : {} });
      const refused = response.status === 403 && (await response.text()).includes(message);
      assert.equal(refused, !opened.includes(route), `${area} ${level} ${route}: ${response.status}`);
    }));
    for (const [owns, field] of Object.entries(FIELD)) {
      const { status } = await call('/api/admin/settings', { cookie: custom, method: 'PUT', json: { [field]: field === 'checkInterval' ? 2 : field === 'confirmDown' ? false : '#112233' } });
      assert.equal(status, owns === area && level === 2 ? 200 : 403, `${area} ${level} ${field}`);
    }
    const seen = await (await call('/api/services', { cookie: custom })).text();
    assert.equal(/secret-(header|token)/.test(seen), area === 'services' && level === 2);
    assert.equal(seen.includes('heartbeatToken'), area === 'services');
    if (area === 'notifications') assert.equal((await (await call('/api/notifications', { cookie: custom })).text()).includes('secret-hook'), level === 2);
  }
  for (const field of ['customJs', 'customCss', 'cfApiToken', 'adminPanelPath', 'toString', '__proto__']) {
    await setLevel({ role: 'custom', access: Object.fromEntries(Object.keys(OPEN).map((a) => [a, 2])) });
    assert.equal((await mf.dispatchFetch('http://localhost/api/admin/settings', { method: 'PUT', headers: { cookie: custom, 'content-type': 'application/json' }, body: `{"${field}":"x"}` })).status, 403, field);
  }
  // Back to a ready-made level: the custom choices no longer count.
  await ok(await setLevel({ role: 'viewer' }));
  assert.equal((await call('/api/notifications', { cookie: custom })).status, 403);
  assert.ok(!('access' in (await accounts()).find((a) => a.username === 'custom')));

  // Opened in the browser, a refused address shows the 403 page; it does not name the panel.
  const page = await mf.dispatchFetch('http://localhost/api/admin/backup', { headers: { cookie: viewer, accept: 'text/html,*/*' } });
  assert.equal(page.status, 403);
  const text403 = await page.text();
  assert.ok(text403.includes('"view":"forbidden"') && !text403.includes(PANEL));
  // Other spellings of an owner's address do not get through either.
  for (const path of ['/api/admin/backup/', '/api//admin/backup', '//api/admin/backup', '/%61pi/admin/backup', '/api/admin/%62ackup', '/API/admin/backup', '/api/admin/backup?x=/api/settings']) {
    const text = await (await call(path, { cookie: admin })).text();
    assert.ok(!text.includes('exportedAt'), path);
  }

  // Each level may change only its own settings.
  const save = async (cookie, json) => (await call('/api/admin/settings', { cookie, method: 'PUT', json })).status;
  assert.deepEqual([await save(viewer, {}), await save(editor, { checkInterval: 2 }), await save(editor, { brandName: 'x' }), await save(editor, { checkInterval: 2, customJs: 'x' })], [403, 200, 403, 403]);
  assert.deepEqual([await save(admin, { brandName: '</title><script>1</script>' }), await save(admin, { customJs: 'x' }), await save(admin, { cfApiToken: 'x' }), await save(admin, { adminPanelPath: '/x' })], [200, 403, 403, 403]);
  assert.ok(!(await (await call('/')).text()).includes('<script>1</script>'));
  await save(owner, { brandName: 'Status', customJs: '' });

  // Someone who only looks does not get stored credentials.
  for (const path of ['/api/services', '/api/services/s']) {
    assert.ok(!/secret-(header|token)/.test(await (await call(path, { cookie: viewer })).text()), path);
    assert.ok(/secret-token/.test(await (await call(path, { cookie: editor })).text()), path);
  }

  // A role change and a removal work at once, on the sessions already open.
  const id = monaId;
  const pending = (await ok(await renew({ password: PASSWORD }))).code;
  assert.equal((await call('/api/admin/accounts/' + id, { cookie: owner, method: 'PUT', json: { role: 'admin' } })).status, 403);
  await ok(await call('/api/admin/accounts/' + id, { cookie: owner, method: 'PUT', json: { password: PASSWORD, role: 'admin' } }));
  assert.equal((await call('/api/notifications', { cookie: viewer })).status, 200);
  await ok(await call('/api/admin/accounts/' + id, { cookie: owner, method: 'DELETE' }));
  assert.equal((await call('/api/notifications', { cookie: viewer })).status, 401);
  assert.equal((await call(PANEL, { cookie: viewer })).headers.get('location'), PANEL + '/login');
  assert.equal((await signIn('mona', 'Third-Pass-48!')).status, 401);
  assert.equal((await open({ code: pending, password: 'Back-Again-45!' })).status, 410);

  assert.equal((await call('/api/admin/backup', { cookie: owner })).status, 200);

  // The owner's own username: needs the password, a valid and free name, and only its own route changes it.
  const rename = (json, cookie = owner) => call('/api/admin/username', { cookie, method: 'POST', json });
  assert.equal((await rename({ username: 'boss', password: 'wrong' })).status, 403);
  for (const username of ['a b', 'ab', '', undefined, 'eddy', 'Manager']) assert.equal((await rename({ username, password: PASSWORD })).status, 400, String(username));
  await save(owner, { adminUsername: 'sneaky' });
  assert.equal((await signIn('admin', PASSWORD)).status, 200);
  assert.equal((await ok(await rename({ username: ' Boss ', password: PASSWORD }))).username, 'boss');
  assert.equal((await signIn('admin', PASSWORD)).status, 401);
  for (const name of ['boss', 'Boss ']) assert.equal((await signIn(name, PASSWORD)).status, 200);
  assert.ok((await (await call(PANEL, { cookie: owner })).text()).includes('"me":{"role":"owner","name":"boss"'));
  assert.equal((await add({ username: 'boss', role: 'viewer' })).status, 400);
  await ok(await add({ username: 'admin', role: 'viewer' }));

  // One's own picture: any level, small images only, shown to its owner and on the admins page.
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  const picture = (cookie, image) => call('/api/admin/avatar', { cookie, method: 'POST', json: { image } });
  const eddy = (await accounts()).find((a) => a.username === 'eddy');
  for (const bad of ['https://e.com/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,"><script>', 'data:image/png;base64,' + 'A'.repeat(60_000), 7]) assert.equal((await picture(editor, bad)).status, 400);
  assert.equal((await picture(undefined, PNG)).status, 401);
  await ok(await picture(editor, PNG));
  assert.ok((await (await call(PANEL, { cookie: editor })).text()).includes(`"avatar":"${PNG}"`));
  assert.ok(!(await (await call(PANEL, { cookie: owner })).text()).includes('"avatar"'));
  assert.equal((await accounts()).find((a) => a.username === 'eddy').avatar, PNG);
  await ok(await picture(owner, PNG));
  assert.equal((await ok(await call('/api/admin/accounts', { cookie: owner }))).ownerAvatar, PNG);
  assert.ok(!JSON.stringify(await (await call('/api/settings')).json()).includes('avatar'));
  await ok(await picture(owner, ''));
  assert.equal((await db.prepare("SELECT group_concat(key) AS k FROM settings WHERE key GLOB 'avatar:*'").first()).k, 'avatar:' + eddy.id);

  // A session lasts while it is used. Tokens are signed here with the stored secret to move their time.
  {
    const secret = await db.prepare("SELECT value FROM settings WHERE key = 'session_secret'").first('value');
    const part = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
    const read = (cookie) => JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString());
    const make = (claims) => { const body = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part(claims); return 'auth=' + body + '.' + createHmac('sha256', secret).update(body).digest('base64url'); };
    const now = Math.floor(Date.now() / 1000), hour = 3600;
    const works = async (cookie) => (await call('/api/admin/settings', { cookie })).status;
    const renew = (cookie, headers = {}) => mf.dispatchFetch('http://localhost/api/auth/renew', { method: 'POST', headers: { ...(cookie ? { cookie } : {}), ...headers } });
    const choose = async (sessionHours) => (await ok(await call('/api/admin/settings', { cookie: owner, method: 'PUT', json: { sessionHours } }))).settings.sessionHours;
    const start = read(owner);
    assert.equal(start.exp - start.use, 24 * hour);
    // Signed in ten days ago and used 23 hours ago: still in, and using it gives 24 hours more.
    const old = make({ sub: 'boss', iat: now - 240 * hour, use: now - 23 * hour, exp: now + hour });
    assert.equal(await works(old), 200);
    const next = 'auth=' + (await ok(await renew(old, { origin: 'http://localhost' }))).token;
    assert.ok(read(next).iat === now - 240 * hour && read(next).exp >= now + 24 * hour);
    assert.equal(await works(next), 200);
    // Unused for longer, signed by someone else, or missing: nothing to renew.
    const over = make({ sub: 'boss', iat: now - 25 * hour, use: now - 25 * hour, exp: now - hour });
    for (const bad of [over, old + 'x', undefined]) assert.deepEqual([await works(bad), (await renew(bad)).status], [401, 401]);
    // A token from the release before this one has no `use`.
    assert.deepEqual([await works(make({ sub: 'boss', iat: now - hour, exp: now + 23 * hour })), await works(make({ sub: 'boss', iat: now - 25 * hour, exp: now + hour }))], [200, 401]);
    // Another site cannot read a session out of the answer.
    assert.equal((await renew(old, { origin: 'https://evil.example' })).status, 403);
    // A shorter time counts at once; a value that is not offered means a day.
    const idle = make({ sub: 'boss', iat: now - 2 * hour, use: now - 2 * hour, exp: now + 22 * hour });
    assert.equal(await choose(1), 1);
    assert.equal(await works(idle), 401);
    const short = read('auth=' + (await ok(await renew(owner))).token);
    assert.equal(short.exp - short.use, hour);
    assert.equal(await choose(720), 720);
    assert.equal(await works(idle), 200);
    for (const bad of [0, -5, 'x', 99999]) assert.equal(await choose(bad), 24);
    // Renewing keeps the moment of signing in, so an account's new password still ends its older sessions.
    const { code: link } = await ok(await add({ username: 'idler', role: 'viewer' }));
    const idler = 'auth=' + (await ok(await open({ code: link, password: 'Idle-Pass-41!' }))).token;
    const id = link.split('.')[0];
    assert.equal((await call('/api/admin/settings', { cookie: idler, method: 'PUT', json: { sessionHours: 720 } })).status, 403);
    const kept = 'auth=' + (await ok(await renew(idler))).token;
    assert.equal(await works(kept), 200);
    const early = 'auth=' + (await ok(await renew(idler))).token;
    await db.prepare("UPDATE settings SET value = json_set(value, '$.passwordSetAt', ?) WHERE key = ?").bind(read(early).iat + 1, 'admin-account:' + id).run();
    assert.deepEqual([await works(early), (await renew(early)).status], [401, 401]);
    await db.prepare('DELETE FROM settings WHERE key = ?').bind('admin-account:' + id).run();
  }

  // A passkey signs the owner in by itself; the password's second step is only the authenticator code.
  {
    const b64 = (x) => Buffer.from(x).toString('base64url');
    const sha = (x) => createHash('sha256').update(x).digest();
    const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { publicKey, privateKey } = pair();
    const jwk = publicKey.export({ format: 'jwk' });
    const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
    const id = b64('key-1');
    const from = (path, json, ip = '10.9.0.1') => mf.dispatchFetch('http://localhost/api/auth/' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(json) });
    const loginPage = async () => (await call(PANEL + '/login')).text();
    const store = (rpID) => db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').bind('passkey:' + id, JSON.stringify({ id, name: 'Test', rpID, publicKey: b64(cose), counter: 0, createdAt: '2026' })).run();
    let counter = 0;
    const answer = ({ options }, { key = privateKey, flags = 5, origin = 'http://localhost', as = id } = {}) => {
      const count = Buffer.alloc(4); count.writeUInt32BE(++counter);
      const data = Buffer.concat([sha('localhost'), Buffer.from([flags]), count]);
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
      return { id: as, rawId: as, type: 'public-key', clientExtensionResults: {}, response: { authenticatorData: b64(data), clientDataJSON: b64(client), signature: b64(sign('sha256', Buffer.concat([data, sha(client)]), key)) } };
    };
    // Without a key for this address there is no button and nothing is stored.
    await store('other.example');
    assert.equal((await from('passkey/options', {})).status, 404);
    assert.ok((await loginPage()).includes('"passkey":false'));
    await store('localhost');
    assert.ok((await loginPage()).includes('"passkey":true'));
    // With only a passkey, the password goes straight in.
    assert.ok((await ok(await from('login', { username: 'boss', password: PASSWORD }))).token);
    await db.batch([db.prepare("INSERT OR REPLACE INTO settings VALUES ('totp_enabled', 'true')"), db.prepare("INSERT OR REPLACE INTO settings VALUES ('totp_secret', 'JBSWY3DPEHPK3PXP')")]);
    const step = await ok(await from('login', { username: 'boss', password: PASSWORD }));
    assert.deepEqual(Object.keys(step).sort(), ['preAuthToken', 'requires2FA', 'success']);
    // The passkey asks for no code, and does not tell which keys exist.
    const ask = async (ip) => ok(await from('passkey/options', {}, ip));
    const first = await ask();
    assert.ok(!JSON.stringify(first).includes(id) && first.options.userVerification === 'required');
    const good = { token: first.token, response: answer(first) };
    const signedIn = 'auth=' + (await ok(await from('passkey', good))).token;
    assert.equal((await call('/api/admin/accounts', { cookie: signedIn })).status, 200);
    assert.equal((await from('passkey', good)).status, 401, 'used twice');
    // Another key, no fingerprint or PIN, another site, an unknown key, or another request's answer.
    let n = 0;
    for (const wrong of [{ key: pair().privateKey }, { flags: 1 }, { origin: 'https://evil.example' }, { as: b64('key-2') }]) {
      const asked = await ask('10.9.1.' + ++n);
      assert.equal((await from('passkey', { token: asked.token, response: answer(asked, wrong) })).status, 401, JSON.stringify(Object.keys(wrong)));
    }
    const [one, two] = [await ask('10.9.2.1'), await ask('10.9.2.1')];
    assert.equal((await from('passkey', { token: one.token, response: answer(two) })).status, 401);
    // The two kinds of proof do not stand in for each other.
    assert.equal((await from('passkey', { token: step.preAuthToken, response: answer(two) })).status, 401);
    assert.equal((await from('verify-2fa', { preAuthToken: two.token, code: '123456' })).status, 401);
    for (const empty of [{}, { token: 1 }, { token: (await ask('10.9.2.2')).token }]) assert.equal((await from('passkey', empty)).status, 401);
    // Asking is limited for each address, without using up its password attempts.
    const asks = []; for (let i = 0; i < 6; i++) asks.push((await from('passkey/options', {}, '10.9.3.1')).status);
    assert.deepEqual(asks, [200, 200, 200, 200, 200, 429]);
    assert.equal((await from('login', { username: 'boss', password: PASSWORD }, '10.9.3.1')).status, 200);
    await db.prepare("DELETE FROM settings WHERE key IN ('totp_enabled', 'totp_secret') OR key GLOB 'passkey:*'").run();
    assert.equal((await from('passkey', { token: (two).token, response: answer(two) })).status, 401);
  }

  // The panel's address: owner and password only, a safe free name, and it cannot be set around its route.
  const move = (json, cookie = owner) => call('/api/admin/panel-path', { cookie, method: 'POST', json });
  assert.equal((await move({ path: 'new-panel', password: PASSWORD }, admin)).status, 403);
  assert.equal((await move({ path: 'new-panel', password: 'wrong' })).status, 403);
  for (const path of ['', 'abc', 'a/bcd', 'a b c d', 'Admin', '/uptime', 'set-password', '../x-y-z', 'پنل-من', undefined]) assert.equal((await move({ path, password: PASSWORD })).status, 400, String(path));
  // The header button: always for someone signed in, for visitors only when the owner turns it on.
  const button = async (cookie) => JSON.parse((await (await call('/', { cookie })).text()).match(/__MF__=(\{.*?\});/)[1]).panel;
  assert.deepEqual([await button(), await button('auth=wrong'), await button(owner), await button(admin)],
    [undefined, undefined, { path: PANEL, signedIn: true }, { path: PANEL, signedIn: true }]);
  assert.equal(await save(admin, { showLogin: true }), 403);
  assert.equal(await save(owner, { showLogin: true }), 200);
  assert.deepEqual([await button(), await button(owner)], [{ path: PANEL + '/login', signedIn: false }, { path: PANEL, signedIn: true }]);
  assert.equal(await save(owner, { showLogin: false }), 200);
  assert.equal(await button(), undefined);
  await save(owner, { adminPanelPath: '/sneaky' });
  assert.equal((await call(PANEL, { cookie: owner })).status, 200);
  assert.equal((await ok(await move({ path: '/New-Panel', password: PASSWORD }))).path, '/new-panel');
  assert.equal((await call(PANEL, { cookie: owner })).status, 404);
  assert.equal((await call('/new-panel', { cookie: owner })).status, 200);
  assert.equal((await call('/new-panel/login')).status, 200);
  await ok(await move({ path: PANEL, password: PASSWORD }));

  // The owner's own password follows the same rules, and changing it signs out the older sessions.
  const change = (newPassword, currentPassword = PASSWORD) => call('/api/admin/password', { cookie: owner, method: 'POST', json: { currentPassword, newPassword } });
  assert.equal((await change('Owner-Pass-47!', 'wrong')).status, 403);
  for (const bad of ['Sh0rt-pw!', 'only-small-1!', 'My-Boss-Pass-1!', 'Aa1!bcdefg' + 'x'.repeat(191), 1234567890, null]) assert.equal((await change(bad)).status, 400, String(bad));
  const renewed = 'auth=' + (await ok(await change('Owner-Pass-47!'))).token;
  assert.equal((await call('/api/admin/accounts', { cookie: owner })).status, 401);
  assert.equal((await call('/api/admin/accounts', { cookie: renewed })).status, 200);
  assert.equal((await signIn('boss', PASSWORD)).status, 401);
  assert.equal((await signIn('boss', 'Owner-Pass-47!')).status, 200);
  console.log('Account checks passed,', routes.length, 'routes');
} finally {
  await mf.dispose();
}
