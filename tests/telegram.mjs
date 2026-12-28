// Run with node tests/telegram.mjs
import assert from 'node:assert/strict';
import { TelegramProvider, alertHtml } from '../src/modules/notifications/providers/telegram.ts';
import { ALERT_TEMPLATES, faDuration, isReadyMade, sampleAlert, stillDown, telegramMarkdown } from '../src/shared/alert-text.ts';

const html = alertHtml({ title: '🔴 <b>&"x', error: 'a < b', url: 'https://e.com/?a=1&b=2', at: new Date(0) });
assert.ok(html.includes('<h3>🔴 &lt;b&gt;&amp;&quot;x</h3>') && html.includes('a &lt; b') && html.includes('?a=1&amp;b=2') && html.includes('unix="0"'));
assert.ok(!html.includes('کد پاسخ') && !html.includes('undefined'));
assert.equal(faDuration(0), 'کمتر از یک دقیقه');
assert.equal(faDuration(1505), '۱ روز و ۱ ساعت و ۵ دقیقه');

assert.deepEqual(stillDown('fa', 65), { title: '🔁 *هنوز قطع است* (۱ ساعت و ۵ دقیقه)', plain: '۱ ساعت و ۵ دقیقه است که قطع است.' });
assert.equal(stillDown('en', 65).plain, 'Still down for 1 h 5 min.');
assert.deepEqual([stillDown('en', 0), stillDown('en', 120)].map((r) => r.plain), ['Still down for 0 min.', 'Still down for 2 h.']);
assert.ok(isReadyMade(ALERT_TEMPLATES.en.down.replace(/\n/g, '\r\n') + '\n') && isReadyMade(ALERT_TEMPLATES.fa.recovery) && !isReadyMade(ALERT_TEMPLATES.fa.down + ' x') && !isReadyMade(''));

// Each answer is the status of one try, in order.
async function send(card, ...answers) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([url.split('/').pop(), JSON.parse(init.body)]);
    const [status, text = ''] = answers[calls.length - 1];
    return new Response(text, { status });
  };
  const error = await TelegramProvider.sendMessage('t', '1', '*hi*', 'https://s.example/', 'id', 'tcp://x:1', card).then(() => '', (e) => e.message);
  return { error, calls, tries: calls.map(([method, body]) => method + (body.parse_mode ?? '')) };
}
const card = { title: 'x' };
const rich = await send(card, [200]);
assert.deepEqual(rich.tries, ['sendRichMessage']);
assert.equal(rich.calls[0][1].rich_message.is_rtl, true);
// Telegram refuses a button that is not a web address, and with it the whole alert.
assert.deepEqual(rich.calls[0][1].reply_markup.inline_keyboard.flat().map((b) => b.url), ['https://s.example/monitoring/id', 'https://s.example']);
assert.deepEqual((await send(undefined, [200])).tries, ['sendMessageMarkdown']);
assert.deepEqual((await send(card, [404], [400, "can't parse entities"], [200])).tries, ['sendRichMessage', 'sendMessageMarkdown', 'sendMessage']);
for (const answer of [[401], [429], [400, 'Bad Request: chat not found']]) {
  const r = await send(card, answer);
  assert.equal(r.calls.length, 1);
  assert.ok(r.error);
}
// The panel's preview reads the Markdown as Telegram does.
assert.deepEqual(telegramMarkdown('a *b* _c_ `d_e` [f](https://g) [h] \\*i'), [
  { text: 'a ' }, { text: 'b', as: 'bold' }, { text: ' ' }, { text: 'c', as: 'italic' }, { text: ' ' }, { text: 'd_e', as: 'code' },
  { text: ' ' }, { text: 'f', as: 'link', url: 'https://g' }, { text: ' h *i' }]);
for (const open of ['a *b', 'a_b', '`x', '[x', '```x`']) assert.equal(telegramMarkdown(open), undefined);
for (const lang of ['fa', 'en']) for (const kind of ['down', 'recovery']) {
  const ready = sampleAlert(kind, ALERT_TEMPLATES[lang][kind], lang, 'Brand');
  assert.ok(ready.card && telegramMarkdown(ready.text) && !ready.text.includes('{{'), lang + kind);
}
const own = sampleAlert('down', '{{ service_name }} {{nope}} {{toString}}', 'en', 'Brand');
assert.deepEqual([own.card, own.text], [undefined, 'Test service {{nope}} {{toString}}']);
console.log('Telegram checks passed');
