// Run with node tests/backup.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';
import { BACKUP_TABLES } from '../src/shared/backup.ts';

const script = readFileSync(process.argv[2], 'utf8');
const names = Object.keys(BACKUP_TABLES);

async function start(password) {
  const telegram = [];
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
    d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: password },
    async outboundService(request) {
      const { hostname, pathname } = new URL(request.url);
      if (hostname !== 'api.telegram.org') return new Response('ok');
      const [, bot, method] = pathname.split('/');
      const body = method === 'sendDocument' ? Object.fromEntries(await request.formData()) : await request.json();
      telegram.push({ bot, method, ...body });
      return bot === 'botbad:x' ? Response.json({ description: 'Unauthorized' }, { status: 401 }) : Response.json({ ok: true, result: { message_id: 1 } });
    },
  });
  const db = await mf.getD1Database('DB');
  for (const name of readdirSync('migrations').filter((n) => n.endsWith('.sql')).sort()) {
    for (const stmt of readFileSync('migrations/' + name, 'utf8').replace(/--.*$/gm, '').split(';')) if (stmt.trim()) await db.prepare(stmt).run();
  }
  const call = async (path, json, method = json ? 'POST' : 'GET', cookie = 'auth=' + token) => {
    const r = await mf.dispatchFetch('http://localhost/api' + path, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: json && JSON.stringify(json) });
    return { status: r.status, body: await r.json() };
  };
  let token = '';
  token = (await call('/auth/login', { username: 'admin', password })).body.token;
  assert.ok(token);
  const rows = async (table) => (await db.prepare(`SELECT * FROM ${table} ORDER BY ${BACKUP_TABLES[table].key.join()}`).all()).results;
  return { mf, db, call, telegram, rows, worker: await mf.getWorker() };
}

const a = await start('first-password-1'), b = await start('second-password-2');

// A table nobody thought of would be missing from backups without a word.
const { results } = await a.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf*' AND name NOT GLOB 'sqlite*'").all();
assert.deepEqual(results.map((r) => r.name).filter((n) => !names.includes(n)).sort(), ['alert_messages', 'node_votes', 'node_watch'], 'add a new table to BACKUP_TABLES, or here when it only holds passing things');

const now = Math.floor(Date.now() / 1000), slot = Math.floor(now / 900);
const run = (sql, ...v) => a.db.prepare(sql).bind(...v).run();
await run(`INSERT INTO services(id,name,url,headers,check_regions,group_name,heartbeat_token,last_status,last_checked_at,consecutive_fails,created_at) VALUES
  ('s1','سرویس "یک"','https://one.example','{"x":"y"}','["IR"]','g',NULL,'unhealthy',?1,3,?1), ('s2','two','https://two.example',NULL,NULL,NULL,NULL,'paused',?1,0,?1), ('s3','beat','https://x',NULL,NULL,NULL,'tok','healthy',?1,0,?1)`, now - 90000);
await run(`INSERT INTO notifications(id,type,config,enabled,created_at) VALUES ('n1','telegram','{"botToken":"alert:x","chatId":"-1","backupChatId":"-2"}',1,?1), ('n2','slack','{"webhookUrl":"https://hook.example"}',0,?1)`, now);
await run(`INSERT INTO incidents(id,title,message,severity,is_active,start_at,created_at) VALUES ('i1','t','m','info',0,?1,?1)`, now - 500);
await run(`INSERT INTO incident_updates VALUES ('i1',?1,'u1','fixing','# متن'), ('i1',?1,'u2','resolved','ok')`, now * 1000);
await run(`INSERT INTO incident_services VALUES ('i1','s1')`);
await run(`INSERT INTO push_subscribers VALUES ('https://push.example/1','k','a',?)`, now);
await run(`INSERT INTO nodes(id,name,mode,token_hash,port,address,every,limits,info,state,seen_at,points,created_at) VALUES ('d1','srv','push','h',1,'',60,'{}','{"os":"x"}','up',?1,'[[1,2]]',?1)`, now - 90000);
await run(`INSERT INTO node_hours VALUES ('d1',1,'[]')`);
await run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 450) INSERT INTO node_long SELECT 'd1', i, '[[' || i || ']]' FROM n`);
await run(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i < 2879) INSERT INTO check_slots(service_id,slot,total,healthy,rt_sum,rt_count,last_status) SELECT s.id, ? - i, 15, 15, i, 15, 'healthy' FROM n, services s`, slot);
// Several at the same second, so a page ends between two of them.
await run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 7000) INSERT INTO check_failures(service_id,timestamp,id,response_time,error) SELECT 's1', ? + i / 7, 'f' || i, i, 'خطا' FROM n`, now - 9000);
for (const [k, v] of Object.entries({ 'admin-account:x': '{"id":"x","username":"mona","role":"viewer","createdAt":"2026"}', 'avatar:x': 'data:image/png;base64,AA', maintenance_windows: '[]', agents: '{"on":true}', vapid_keys: '{"publicKey":"p"}',
  alert_targets: '{"s1":["n1"]}', service_order: '["s2","s1"]', admin_username: 'olduser', totp_enabled: 'false', admin_panel_path: '/manage-old', 'passkey:q': '{"id":"q"}', 'cache:uptime:1': 'old', 'login-fail:1': '{}' })) {
  await run('INSERT OR REPLACE INTO settings VALUES (?, ?)', k, v);
}

// Read as the panel does, page by page.
const tables = {};
let pages = 0;
for (const name of names) {
  tables[name] = { columns: [], rows: [] };
  let after;
  do {
    const { status, body } = await a.call(`/admin/backup?table=${name}${after ? '&after=' + encodeURIComponent(JSON.stringify(after)) : ''}`);
    assert.equal(status, 200, name);
    tables[name].columns = body.columns;
    tables[name].rows.push(...body.rows);
    after = body.next;
    pages++;
  } while (after);
}
assert.ok(pages > names.length + 4);
for (const name of names) if (name !== 'settings') assert.equal(tables[name].rows.length, (await a.rows(name)).length, name);
const saved = tables.settings.rows.map((r) => r[tables.settings.columns.indexOf('key')]);
for (const key of ['admin_username', 'admin_password_hash', 'totp_enabled', 'admin_panel_path', 'session_secret', 'passkey:q', 'cache:uptime:1', 'login-fail:1']) assert.ok(!saved.includes(key), key);
assert.equal((await a.call('/admin/backup?table=sqlite_master')).status, 400);
assert.equal((await a.call('/admin/backup?table=services&after=[1,2]')).status, 400);
assert.equal((await a.call('/admin/backup?table=services', undefined, 'GET', '')).status, 401);

// Onto an installation with another password, twice: nothing is doubled.
await b.db.prepare("INSERT INTO services(id,name,url,last_status,last_checked_at,created_at) VALUES ('s1','before','https://b','healthy',5,1), ('own','stays','https://o','healthy',5,1)").run();
await b.db.prepare("INSERT OR REPLACE INTO settings VALUES ('cache:uptime:1','stale')").run();
for (let i = 0; i < 2; i++) for (const name of names) {
  const { status, body } = await b.call('/admin/restore', { tables: { [name]: tables[name] } });
  assert.equal(status, 200, name + JSON.stringify(body));
}
for (const name of names) {
  const live = name === 'services' ? ['last_status', 'last_checked_at', 'consecutive_fails'] : name === 'nodes' ? ['state', 'seen_at'] : [];
  const clean = (rows) => rows.filter((r) => r.id !== 'own' && (name !== 'settings' || saved.includes(r.key))).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !live.includes(k))));
  assert.deepEqual(clean(await b.rows(name)), clean(await a.rows(name)), name);
}
// The states are this installation's own, so no false alert goes out.
const state = Object.fromEntries((await b.rows('services')).map((s) => [s.id, [s.last_status, s.last_checked_at]]));
assert.deepEqual([state.s1, state.own, state.s2[0], state.s3[0]], [['healthy', 5], ['healthy', 5], 'paused', null]);
assert.ok(state.s3[1] >= now);
assert.deepEqual((await b.rows('nodes')).map((n) => [n.state, n.seen_at]), [['new', 0]]);
assert.equal(await b.db.prepare("SELECT value FROM settings WHERE key = 'cache:uptime:1'").first(), null);
// The owner signs in here as before.
assert.equal((await b.call('/auth/login', { username: 'admin', password: 'second-password-2' })).status, 200);
assert.equal((await b.call('/admin/backup?table=services')).status, 200);
assert.equal((await b.call('/admin/restore', { tables: { services: { columns: ['name'], rows: [['x']] } } })).status, 400);
assert.equal((await b.call('/admin/restore', { hello: 1 })).status, 400);

// A file from before version 4 keeps its ids now, and does not touch the sign-in.
const old = { version: '2.0.0', settings: { brandName: 'Old', adminUsername: 'olduser', adminPasswordHash: 'x', totpEnabled: true, totpSecret: 'x', adminPanelPath: '/old' },
  services: [{ id: 'o1', name: 'old', url: 'https://o1', method: 'GET', timeout: 1000, expectedStatus: 200, checkType: 'direct', showUrl: false, headers: { a: 'b' }, checkRegions: ['DE'], paused: true, createdAt: '2026-01-02T00:00:00.000Z' }],
  notifications: [{ id: 'on', type: 'slack', enabled: false, config: { webhookUrl: 'https://h' } }],
  incidents: [{ id: 'oi', title: 't', message: 'm', isActive: true, startAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-02T00:00:00.000Z', affected: [{ id: 'o1' }], updates: [{ id: 'ou', status: 'fixing', message: 'x', createdAt: '2026-01-02T00:00:00.000Z' }, { status: 'nope', message: 'x', createdAt: 'x' }] }] };
for (let i = 0; i < 2; i++) assert.equal((await b.call('/admin/restore', old)).status, 200);
const one = (sql) => b.db.prepare(sql).first();
assert.deepEqual(await one("SELECT name, headers, check_regions, show_url, last_status, max_retries, created_at FROM services WHERE id = 'o1'"),
  { name: 'old', headers: '{"a":"b"}', check_regions: '["DE"]', show_url: 0, last_status: 'paused', max_retries: 1, created_at: 1767312000 });
assert.equal((await one("SELECT enabled FROM notifications WHERE id = 'on'")).enabled, 0);
assert.deepEqual(await one("SELECT (SELECT COUNT(*) FROM incidents) AS i, (SELECT COUNT(*) FROM incident_updates WHERE incident_id = 'oi') AS u, (SELECT COUNT(*) FROM incident_services WHERE incident_id = 'oi') AS s"), { i: 2, u: 1, s: 1 });
assert.equal((await one("SELECT value FROM settings WHERE key = 'brand_name'")).value, 'Old');
assert.equal((await b.call('/auth/login', { username: 'admin', password: 'second-password-2' })).status, 200);

// Backups have their own bot and chat; a test holds nothing of the backup, and a failure says why.
const last = () => a.telegram.at(-1);
await a.call('/admin/backup/telegram', { test: true });
assert.deepEqual([last().bot, last().chat_id, last().method], ['botalert:x', '-2', 'sendMessage']);
await a.call('/admin/backup/telegram', { test: true, botToken: 'own:x', chatId: '-9' });
assert.deepEqual([last().bot, last().chat_id], ['botown:x', '-9']);
const failed = await a.call('/admin/backup/telegram', { test: true, botToken: 'bad:x' });
assert.ok(failed.status === 502 && /401/.test(failed.body.error));
await a.call('/admin/settings', { autoBackupBotToken: 'own:x', autoBackupChatId: '-9', autoBackupTelegram: true }, 'PUT');
const sent = async () => { const file = JSON.parse(await last().document.text()); return [last().bot, last().chat_id, file.history, file.tables.services.rows.length, file.tables.check_slots?.rows.length]; };
assert.equal((await a.call('/admin/backup/telegram', {})).status, 200);
assert.deepEqual(await sent(), ['botown:x', '-9', false, 3, undefined]);
await a.call('/admin/settings', { workersPlan: 'paid' }, 'PUT');
await a.db.prepare("DELETE FROM settings WHERE key = 'last_backup_at'").run();
a.telegram.length = 0;
await a.worker.scheduled({ cron: '* * * * *' });
const documents = a.telegram.filter((m) => m.method === 'sendDocument');
assert.equal(documents.length, 1);
a.telegram.push(documents[0]);
assert.deepEqual((await sent()).slice(0, 4), ['botown:x', '-9', true, 3]);
assert.ok((await sent())[4] > 8000);

// Editing the alerts integration keeps the old backup chat, and its form can be tried before it is saved.
await a.call('/notifications/n1', { config: { chatId: '-5' } }, 'PATCH');
assert.deepEqual(JSON.parse((await a.db.prepare("SELECT config FROM notifications WHERE id = 'n1'").first()).config), { chatId: '-5', botToken: 'alert:x', backupChatId: '-2' });
assert.equal((await a.call('/notifications/test', { id: 'n1', type: 'telegram', config: { chatId: '-7' } })).status, 200);
assert.deepEqual([last().bot, last().chat_id], ['botalert:x', '-7']);
assert.equal((await a.call('/notifications/test', { type: 'telegram', config: { chatId: '-7' } })).status, 400);
assert.equal((await a.call('/notifications/test', { type: 'slack', config: { webhookUrl: 'nope' } })).status, 400);
console.log('Backup checks passed');
await Promise.all([a.mf.dispose(), b.mf.dispose()]);
process.exit(0);
