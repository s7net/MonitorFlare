// OAuth sign-in and access levels. Run with node tests/accounts.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';

const PANEL = '/hidden-panel';
const PASSWORD = 'local-test-only';
let user = {};          // what the provider says about the person signing in
let challenge = '';     // from the authorize address, checked against the verifier
let tokenStatus = 200;
const mf = new Miniflare({
  modules: [{ type: 'ESModule', path: 'index.js', contents: readFileSync(process.argv[2], 'utf8') }],
  compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
  d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: PASSWORD },
  async outboundService(request) {
    const { hostname, pathname } = new URL(request.url);
    if (pathname === '/login/oauth/access_token' || hostname === 'oauth2.googleapis.com') {
      const form = new URLSearchParams(await request.text());
      assert.equal(form.get('client_secret'), 'app-secret');
      assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), challenge);
      assert.match(form.get('redirect_uri'), /^http:\/\/localhost\/api\/auth\/oauth\/(github|google)\/callback$/);
      return Response.json(tokenStatus === 200 ? { access_token: 'provider-token' } : { error: 'bad_verification_code' }, { status: tokenStatus });
    }
    if (hostname === 'api.github.com' || hostname === 'openidconnect.googleapis.com') {
      assert.equal(request.headers.get('authorization'), 'Bearer provider-token');
      return Response.json(user);
    }
    throw new Error('Unexpected request to ' + hostname);
  },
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

  // Turned off, or asked without the hidden address: the routes do not exist.
  assert.equal((await call('/api/auth/oauth/github?panel=' + PANEL)).status, 404);
  for (const p of ['github', 'google']) {
    assert.equal((await call('/api/admin/oauth/' + p, { cookie: owner, method: 'PUT', json: { clientId: 'app' } })).status, 400);
    await ok(await call('/api/admin/oauth/' + p, { cookie: owner, method: 'PUT', json: { clientId: 'app', clientSecret: 'app-secret' } }));
  }
  assert.equal((await call('/api/auth/oauth/github')).status, 404);
  assert.equal((await call('/api/auth/oauth/github?panel=/manage-x7k9')).status, 404);
  assert.equal((await call('/api/auth/oauth/github/callback?code=c&state=x')).status, 404);
  assert.equal((await call('/api/auth/oauth/other?panel=' + PANEL)).status, 404);
  assert.ok(!(await (await call('/api/admin/accounts', { cookie: owner })).text()).includes('app-secret'));
  assert.ok((await (await call(PANEL + '/login')).text()).includes('"oauth":["github","google"]'));

  /** The whole flow; resolves to the session cookie, or to the address of the refusal. */
  async function signIn(provider, person, { state, cookie } = {}) {
    user = person;
    const start = await call(`/api/auth/oauth/${provider}?panel=${PANEL}`);
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location'));
    challenge = to.searchParams.get('code_challenge');
    const set = start.headers.get('set-cookie');
    assert.ok(set.includes('HttpOnly') && set.includes('SameSite=Lax'));
    const done = await call(`/api/auth/oauth/${provider}/callback?code=c&state=${state ?? to.searchParams.get('state')}`, { cookie: cookie ?? set.split(';')[0] });
    if (done.status !== 200) return done.headers.get('location') ?? done.status;
    assert.ok((await done.text()).includes(`url=${PANEL}"`));
    const session = done.headers.getSetCookie().find((c) => c.startsWith('auth='));
    assert.ok(session.includes('SameSite=Strict'));
    return session.split(';')[0];
  }
  const add = (json) => call('/api/admin/accounts', { cookie: owner, method: 'POST', json: { password: PASSWORD, ...json } });

  // Adding needs the password and a valid person.
  assert.equal((await add({ provider: 'github', login: 'mona', role: 'viewer', password: 'wrong' })).status, 403);
  for (const bad of [{ role: 'owner' }, { provider: 'gitlab' }, { login: 'a b' }, { provider: 'google', login: 'mona' }]) {
    assert.equal((await add({ provider: 'github', login: 'mona', role: 'viewer', ...bad })).status, 400);
  }
  await ok(await add({ provider: 'github', login: '@Mona', role: 'viewer' }));
  assert.equal((await add({ provider: 'github', login: 'mona', role: 'admin' })).status, 400);
  await ok(await add({ provider: 'google', login: 'Ed@Example.com', role: 'editor' }));
  await ok(await add({ provider: 'github', login: 'manager', role: 'admin' }));

  const mona = { id: 1, login: 'Mona', name: 'Mona Lisa' };
  assert.equal(await signIn('github', { id: 9, login: 'stranger' }), PANEL + '/login?oauth=denied');
  assert.equal(await signIn('github', mona, { state: 'forged' }), PANEL + '/login?oauth=failed');
  assert.equal(await signIn('github', mona, { cookie: 'mf_oauth=google.a.b.%2Fhidden-panel' }), 404);
  tokenStatus = 400;
  assert.equal(await signIn('github', mona), PANEL + '/login?oauth=failed');
  tokenStatus = 200;
  assert.equal(await signIn('google', { sub: 'g1', email: 'ed@example.com', email_verified: false }), PANEL + '/login?oauth=failed');
  // The same name at another provider is another person.
  assert.equal(await signIn('google', { sub: 'g2', email: 'mona@example.com', email_verified: true }), PANEL + '/login?oauth=denied');

  const viewer = await signIn('github', mona);
  const editor = await signIn('google', { sub: 'g1', email: 'ed@example.com', email_verified: true, name: 'Ed' });
  const admin = await signIn('github', { id: 3, login: 'manager' });
  // The account now belongs to that GitHub user id: a renamed owner keeps it, a new holder of the name does not get it.
  assert.equal(await signIn('github', { id: 77, login: 'mona' }), PANEL + '/login?oauth=denied');
  assert.match(await signIn('github', { ...mona, login: 'mona-new' }), /^auth=/);
  assert.equal((await accounts()).find((a) => a.provider === 'github').login, 'mona-new');
  assert.ok((await (await call(PANEL, { cookie: viewer })).text()).includes('"me":{"role":"viewer","name":"Mona Lisa","provider":"github"}'));

  // Every route in the source, for every role. Public ones stay open; the rest need at least the role written here.
  const PUBLIC = new Set(['GET /settings', 'GET /version', 'GET /uptime', 'GET /services', 'GET /services/:id', 'GET /services/:id/hourly', 'GET /services/:id/checks',
    'GET /incidents', 'GET /incidents/history', 'GET /incidents/:id', 'GET /maintenance', 'GET /push/public-key', 'POST /push/visitors', 'DELETE /push/visitors',
    'POST /auth/login', 'POST /auth/verify-2fa', 'GET /auth/verify', 'GET /auth/oauth/:provider', 'GET /auth/oauth/:provider/callback', 'ALL /heartbeat/:token']);
  const NEEDS = { viewer: ['GET /admin/settings', 'GET /admin/incidents', 'GET /admin/maintenance', 'GET /admin/ssl', 'GET /admin/export/csv'],
    editor: ['POST /services', 'PUT /services/:id', 'DELETE /services/:id', 'POST /admin/test-check', 'POST /admin/ssl/:id/check', 'PUT /admin/monitoring/:id',
      'DELETE /admin/monitoring/:id/history/:scope', 'PUT /admin/service-order', 'PUT /admin/groups', 'PUT /admin/maintenance', 'POST /incidents', 'PUT /incidents/:id',
      'DELETE /incidents/:id', 'POST /incidents/:id/updates', 'PUT /incidents/:id/updates/:updateId', 'PUT /admin/settings', 'POST /admin/settings'],
    admin: ['GET /notifications', 'POST /notifications', 'PATCH /notifications/:id', 'DELETE /notifications/:id', 'POST /notifications/:id/test', 'GET /push/key', 'POST /push/subscribe'] };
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
  const id = (await accounts()).find((a) => a.login === 'mona-new').id;
  assert.equal((await call('/api/admin/accounts/' + id, { cookie: owner, method: 'PUT', json: { role: 'admin' } })).status, 403);
  await ok(await call('/api/admin/accounts/' + id, { cookie: owner, method: 'PUT', json: { password: PASSWORD, role: 'admin' } }));
  assert.equal((await call('/api/notifications', { cookie: viewer })).status, 200);
  await ok(await call('/api/admin/accounts/' + id, { cookie: owner, method: 'DELETE' }));
  assert.equal((await call('/api/notifications', { cookie: viewer })).status, 401);
  assert.equal((await call(PANEL, { cookie: viewer })).headers.get('location'), PANEL + '/login');
  assert.equal(await signIn('github', mona), PANEL + '/login?oauth=denied');

  // Turning a provider off closes its sign-in; the owner's password still works.
  await ok(await call('/api/admin/oauth/google', { cookie: owner, method: 'PUT', json: { clientId: '' } }));
  assert.equal((await call('/api/auth/oauth/google?panel=' + PANEL)).status, 404);
  assert.equal((await call('/api/admin/backup', { cookie: owner })).status, 200);
  console.log('Account checks passed,', routes.length, 'routes');
} finally {
  await mf.dispose();
}
