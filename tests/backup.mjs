// Run with node tests/backup.mjs /path/to/wrangler-dry-run/index.js
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, Response } from 'miniflare';
import { BACKUP_TABLES, cleanBackupDays } from '../src/shared/backup.ts';

const script = readFileSync(process.argv[2], 'utf8');
const names = Object.keys(BACKUP_TABLES);

// What a bot sent or was sent can be downloaded again, as from Telegram.
const stored = new Map();
let storedCount = 0;
const store = (text) => { const id = 'f' + storedCount++; stored.set(id, text); return id; };

async function start(password) {
  const telegram = [];
  const mf = new Miniflare({
    modules: [{ type: 'ESModule', path: 'index.js', contents: script }], compatibilityDate: '2024-09-23', compatibilityFlags: ['nodejs_compat_v2'],
    d1Databases: ['DB'], bindings: { ADMIN_PASSWORD: password },
    async outboundService(request) {
      const { hostname, pathname } = new URL(request.url);
      if (hostname !== 'api.telegram.org') return new Response('ok');
      if (pathname.startsWith('/file/')) return new Response(stored.get(pathname.split('/').at(-1)) ?? '', { status: stored.has(pathname.split('/').at(-1)) ? 200 : 404 });
      const [, bot, method] = pathname.split('/');
      const body = method === 'sendDocument' ? Object.fromEntries(await request.formData()) : await request.json();
      telegram.push({ bot, method, ...body });
      const answers = {
        getFile: () => ({ file_path: 'documents/' + body.file_id }), getWebhookInfo: () => ({ url: bot === 'bottaken:x' ? 'https://other.example/hook' : '' }),
        getChatMember: () => ({ status: body.user_id === 1 ? 'administrator' : 'member' }),
        sendDocument: async () => ({ message_id: 1, document: { file_id: store(await body.document.text()) } }),
      };
      if (bot !== 'botbad:x' && answers[method]) return Response.json({ ok: true, result: await answers[method]() });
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
// Everything comes, the history too: in files a free plan run can make, together the same rows as read page by page.
const files = () => Promise.all(a.telegram.filter((m) => m.method === 'sendDocument').map(async (m) => ({ to: [m.bot, m.chat_id].join(), name: m.document.name, size: m.document.size, ...JSON.parse(await m.document.text()) })));
const whole = (parts, label) => {
  assert.deepEqual(parts.map((f) => [f.to, f.part, f.last, f.exportedAt]), parts.map((_, i) => ['botown:x,-9', i + 1, i === parts.length - 1, parts[0].exportedAt]), label);
  for (const name of names) {
    if (name === 'settings') continue;
    const got = parts.flatMap((f) => (f.tables[name] ? [f.tables[name]] : []));
    assert.deepEqual(got[0].columns, tables[name].columns, label + name);
    assert.deepEqual(got.flatMap((t) => t.rows), tables[name].rows, label + name);
  }
};
const manual = async () => {
  a.telegram.length = 0;
  let next = null;
  do {
    const { status, body } = await a.call('/admin/backup/telegram', { next });
    assert.equal(status, 200, JSON.stringify(body));
    next = body.next;
  } while (next);
  return files();
};
const small = await manual();
whole(small, 'manual ');
// More rows than one free file holds.
await run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 20000) INSERT INTO check_failures(service_id,timestamp,id,response_time,error) SELECT 's2', ? + i / 7, 'g' || i, i, '],["خطا" ' || i || printf('%.60c', 'x') FROM n`, now - 9000);
tables.check_failures.rows = (await a.rows('check_failures')).map((r) => tables.check_failures.columns.map((c) => r[c]));
const large = await manual();
assert.ok(large.length >= 2 && large.every((f) => f.size < 3_000_000), large.map((f) => f.size).join());
assert.ok(large[1].name.endsWith('-part-2.json'));
whole(large, 'large ');
for (const next of [{}, { at: 'x', part: 2, table: 'check_slots' }, { at: '2026-01-01', part: 2, table: 'services' }, { at: '2026-01-01', part: 2, table: 'check_slots', after: [1] }]) {
  assert.equal((await a.call('/admin/backup/telegram', { next })).status, 400, JSON.stringify(next));
}
// By itself: one file a minute until the last, and the next backup so soon has no history.
const tick = () => a.worker.scheduled({ cron: '* * * * *' });
await a.db.prepare("DELETE FROM settings WHERE key = 'last_backup_at'").run();
a.telegram.length = 0;
for (let i = 0; i <= large.length; i++) await tick();
const auto = await files();
// The runs themselves change states and may add checks, so only what is old is counted here.
assert.deepEqual(auto.map((f) => [f.to, f.part, f.last, f.exportedAt]), auto.map((_, i) => ['botown:x,-9', i + 1, i === auto.length - 1, auto[0].exportedAt]));
assert.equal(auto.length, large.length);
const count = (name) => auto.flatMap((f) => f.tables[name]?.rows ?? []).length;
assert.deepEqual([count('check_slots') >= 8640, count('check_failures') >= 27000, count('node_long') >= 450, count('services')], [true, true, true, 3]);
// A file that cannot be sent is tried three times and then given up.
await a.db.prepare("UPDATE settings SET value = ? WHERE key = 'backup_next'").bind(JSON.stringify({ at: new Date().toISOString(), part: 2, table: 'check_slots' })).run();
await a.call('/admin/settings', { autoBackupBotToken: 'bad:x' }, 'PUT');
a.telegram.length = 0;
for (let i = 0; i < 5; i++) await tick();
assert.equal(a.telegram.filter((m) => m.method === 'sendDocument').length, 3);
await a.call('/admin/settings', { autoBackupBotToken: 'own:x' }, 'PUT');
// The interval is free from half an hour up, and a run a few seconds early still counts.
assert.deepEqual([1 / 48, 0.001, 0, 'x', 0.0625, 9999].map(cleanBackupDays), [1 / 48, 1 / 48, 1, 1, 0.0625, 90]);
const { body: { settings: short } } = await a.call('/admin/settings', { autoBackupIntervalDays: 0.001 }, 'PUT');
assert.equal(short.autoBackupIntervalDays, 1 / 48);
const backups = async (secondsAgo) => {
  await a.db.prepare("UPDATE settings SET value = ? WHERE key = 'last_backup_at'").bind(new Date(Date.now() - secondsAgo * 1000).toISOString()).run();
  await a.db.prepare("UPDATE settings SET value = ? WHERE key = 'backup_last_try'").bind(String(Date.now() - secondsAgo * 1000)).run();
  a.telegram.length = 0;
  await a.worker.scheduled({ cron: '* * * * *' });
  return a.telegram.filter((m) => m.method === 'sendDocument').length;
};
assert.deepEqual([await backups(1700), await backups(1785)], [0, 1]);
const [quick] = await files();
assert.deepEqual([quick.history, quick.last, quick.tables.services.rows.length, quick.tables.check_slots], [false, true, 3, undefined]);
// The paid plan sends it all in one file every time.
await a.call('/admin/settings', { workersPlan: 'paid' }, 'PUT');
await backups(1785);
const paid = await files();
assert.deepEqual([paid.length, paid[0].history, paid[0].tables.check_failures.rows.length], [1, true, 27000]);

// Editing the alerts integration keeps the old backup chat, and its form can be tried before it is saved.
await a.call('/notifications/n1', { config: { chatId: '-5' } }, 'PATCH');
assert.deepEqual(JSON.parse((await a.db.prepare("SELECT config FROM notifications WHERE id = 'n1'").first()).config), { chatId: '-5', botToken: 'alert:x', backupChatId: '-2' });
assert.equal((await a.call('/notifications/test', { id: 'n1', type: 'telegram', config: { chatId: '-7' } })).status, 200);
assert.deepEqual([last().bot, last().chat_id], ['botalert:x', '-7']);
assert.equal((await a.call('/notifications/test', { type: 'telegram', config: { chatId: '-7' } })).status, 400);
assert.equal((await a.call('/notifications/test', { type: 'slack', config: { webhookUrl: 'nope' } })).status, 400);
// Restoring from Telegram: nothing is heard until it is turned on, and then only from Telegram and the backup chat.
await a.call('/admin/settings', { workersPlan: 'free', autoBackupTelegram: false }, 'PUT');
let secret;
const hook = async (target, update, key = secret) => {
  target.telegram.length = 0;
  const r = await target.mf.dispatchFetch('http://localhost/api/telegram/backup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': key ?? '' }, body: JSON.stringify(update) });
  return [r.status, target.telegram.filter((m) => m.text).at(-1)];
};
const chat = { id: -9, type: 'supergroup' };
const press = (data, id = 1, where = chat) => ({ callback_query: { id: 'q', from: { id }, data, message: { message_id: 7, chat: where } } });
const write = (text, id = 1, where = chat) => ({ message: { message_id: 8, from: { id }, chat: where, text } });
const turnOn = async (target) => {
  target.telegram.length = 0;
  assert.deepEqual((await target.call('/admin/backup/bot', { on: true })).body, { on: true });
  const set = target.telegram.find((m) => m.method === 'setWebhook');
  assert.ok(set.url.endsWith('/api/telegram/backup') && set.secret_token.length === 64);
  secret = set.secret_token;
};
assert.equal((await hook(a, write('/backups')))[0], 401);
assert.equal((await a.call('/admin/backup/bot', { on: true }, 'POST', '')).status, 401);
await a.call('/admin/settings', { autoBackupBotToken: 'taken:x' }, 'PUT');
assert.match((await a.call('/admin/backup/bot', { on: true })).body.error, /another program/);
await a.call('/admin/settings', { autoBackupBotToken: 'own:x' }, 'PUT');
await turnOn(a);
assert.deepEqual((await a.call('/admin/backup/bot')).body, { on: true });
assert.equal((await hook(a, write('/backups'), 'wrong'))[0], 401);
assert.deepEqual(await hook(a, write('/backups', 1, { id: -8, type: 'private' })), [200, undefined]);
assert.equal((await hook(a, write('hello')))[1], undefined);
assert.equal((await hook(a, write('/backups', 2)))[1], undefined);
assert.match((await hook(a, press('list', 2)))[1].text, /فقط مدیر/);

// The list has the last ten, and a backup in several files is one of them.
const parts = await manual();
assert.ok(parts.length >= 2);
const buttonsOf = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
const sentDocs = a.telegram.filter((m) => m.method === 'sendDocument');
assert.deepEqual(sentDocs.map((m) => Boolean(m.reply_markup)), parts.map((_, i) => i === parts.length - 1));
for (let i = 0; i < 9; i++) await a.db.prepare("UPDATE settings SET value = json_insert(value, '$[#]', json_object('at', ?, 'bot', 'own', 'kind', 'auto', 'history', json('false'), 'parts', json('[{\"part\":1,\"last\":true,\"id\":\"x\"}]'))) WHERE key = 'backup_files'").bind(i + 1).run();
await manual();
const [, menu] = await hook(a, write('/backups@my_bot'));
assert.equal(menu.reply_markup.inline_keyboard.length, 10);
const pick = buttonsOf(menu)[0];
const [, question] = await hook(a, press(pick));
assert.equal(question.method, 'editMessageText');
const go = buttonsOf(question)[0];
assert.ok(go.startsWith('go:l:') && go.length <= 64);

// One file in each run, after a copy of the current state; pressing twice starts one restore.
await run("UPDATE services SET name = 'changed', last_status = 'healthy' WHERE id = 's1'");
await run("DELETE FROM check_failures WHERE service_id = 's2'");
await run("DELETE FROM check_slots");
await hook(a, press(go, 2));
assert.equal(await a.db.prepare("SELECT 1 FROM settings WHERE key = 'backup_restore'").first(), null);
await hook(a, press(go));
const copy = a.telegram.find((m) => m.method === 'sendDocument');
assert.match(await copy.document.text(), /"changed"/);
await hook(a, press(go));
assert.equal(a.telegram.filter((m) => m.method === 'sendDocument').length, 0);
assert.equal((await a.db.prepare("SELECT name FROM services WHERE id = 's1'").first()).name, 'سرویس "یک"');
let runs = 0;
while (await a.db.prepare("SELECT 1 FROM settings WHERE key = 'backup_restore'").first()) { await tick(); assert.ok(++runs < 10); }
assert.equal(runs, parts.length - 1);
assert.match(a.telegram.filter((m) => m.text).at(-1).text, /تمام شد/);
const held = async (target) => [(await target.rows('check_failures')).filter((r) => /^[fg]\d+$/.test(r.id)).length, (await target.rows('check_slots')).length >= 8640];
assert.deepEqual(await held(a), [27000, true]);
const errors = (await a.rows('check_failures')).filter((r) => r.id === 'g5')[0].error;
assert.ok(errors.startsWith('],["خطا" 5'));

// Files sent to the bot of another installation, out of order, and one saved from the panel.
await b.call('/admin/settings', { autoBackupBotToken: 'two:x', autoBackupChatId: '5' }, 'PUT');
await turnOn(b);
const mine = { id: 5, type: 'private' };
const send = async (text) => (await hook(b, { message: { message_id: 9, chat: mine, from: { id: 3 }, document: { file_id: store(text), file_size: 100 } } }))[1];
const texts = await Promise.all(sentDocs.map((m) => m.document.text()));
for (const text of texts.slice(1).reverse()) assert.match((await send(text)).text, /بخش ۱/);
const all = await send(texts[0]);
assert.match(all.text, /کامل رسید/);
await b.db.prepare('DELETE FROM check_failures').run();
await hook(b, press(buttonsOf((await hook(b, press(buttonsOf(all)[0], 3, mine)))[1])[0], 3, mine));
for (runs = 0; await b.db.prepare("SELECT 1 FROM settings WHERE key = 'backup_restore'").first(); runs++) { assert.ok(runs < 10); await b.worker.scheduled({ cron: '* * * * *' }); }
assert.deepEqual(await held(b), [27000, true]);
assert.deepEqual((await b.db.prepare("SELECT value FROM settings WHERE key LIKE 'auto_backup_%' AND (key LIKE '%token' OR key LIKE '%chat_id') ORDER BY key").all()).results.map((r) => r.value), ['two:x', '5']);
assert.equal(await b.db.prepare("SELECT 1 FROM settings WHERE key GLOB 'backup_inbox:*'").first(), null);
assert.match((await send('{"hello":1}')).text, /نیست/);
// Rows that are not split into lines, as in a file saved by an earlier version of the panel.
const plain = await send(JSON.stringify({ version: '4.0.0', exportedAt: '2026-12-01T00:00:00.000Z', history: true, tables: { services: { columns: ['id', 'name', 'url', 'created_at'], rows: [['p1', 'plain', 'https://p', 1]] } } }));
await hook(b, press(buttonsOf(plain)[0].replace('pick', 'go'), 3, mine));
assert.equal((await b.db.prepare("SELECT name FROM services WHERE id = 'p1'").first()).name, 'plain');
// A file that is gone is tried three times; then the restore ends and says so.
const broken = await send(texts[0].replace(/"exportedAt":"[^"]+"/, '"exportedAt":"2026-12-02T00:00:00.000Z"').replace('"last":false', '"last":true'));
stored.delete('f' + (storedCount - 1));
await hook(b, press(buttonsOf(broken)[0].replace('pick', 'go'), 3, mine));
for (runs = 0; await b.db.prepare("SELECT 1 FROM settings WHERE key = 'backup_restore'").first(); runs++) { assert.ok(runs < 5); await b.worker.scheduled({ cron: '* * * * *' }); }
assert.equal(runs, 2);
assert.match(b.telegram.filter((m) => m.text).at(-1).text, /متوقف شد/);
// Another bot in the settings does not answer until it is turned on again.
await b.call('/admin/settings', { autoBackupBotToken: 'three:x' }, 'PUT');
assert.deepEqual((await b.call('/admin/backup/bot')).body, { on: false });
assert.equal((await hook(b, write('/backups', 3, mine)))[1], undefined);
assert.deepEqual((await a.call('/admin/backup/bot', { on: false })).body, { on: false });
assert.equal(a.telegram.at(-1).method, 'deleteWebhook');
console.log('Backup checks passed');
await Promise.all([a.mf.dispose(), b.mf.dispose()]);
process.exit(0);
