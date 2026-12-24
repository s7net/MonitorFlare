// Run with node tests/telegram.mjs
import assert from 'node:assert/strict';
import { TelegramProvider, alertHtml, faDuration } from '../src/modules/notifications/providers/telegram.ts';

const html = alertHtml({ title: '🔴 <b>&"x', error: 'a < b', url: 'https://e.com/?a=1&b=2', at: new Date(0) });
assert.ok(html.includes('<h3>🔴 &lt;b&gt;&amp;&quot;x</h3>') && html.includes('a &lt; b') && html.includes('?a=1&amp;b=2') && html.includes('unix="0"'));
assert.ok(!html.includes('کد پاسخ') && !html.includes('undefined'));
assert.equal(faDuration(0), 'کمتر از یک دقیقه');
assert.equal(faDuration(1505), '۱ روز و ۱ ساعت و ۵ دقیقه');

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
console.log('Telegram checks passed');
