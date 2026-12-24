import assert from 'node:assert/strict';
import { parseInline, parseRichText, plainText } from '../src/shared/rich-text.ts';

const one = (s) => parseInline(s);
assert.deepEqual(one('سلام'), [{ text: 'سلام' }]);
assert.deepEqual(one('a **b** *c*'), [{ text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', italic: true }]);
// Text written before formatting existed stays as it was.
for (const s of ['2*3*4 = 24', 'a * b * c', '** not bold **', '[x](javascript:alert(1))', '<b>x</b>']) assert.deepEqual(one(s), [{ text: s }], s);
assert.deepEqual(one('see https://a.com/x.'), [{ text: 'see ' }, { text: 'https://a.com/x', href: 'https://a.com/x' }, { text: '.' }]);
assert.deepEqual(one('[**go**](https://a.com)'), [{ text: 'go', bold: true, href: 'https://a.com' }]);
assert.deepEqual(one('***x***'), [{ text: 'x', bold: true, italic: true }]);
assert.deepEqual(one('سرویس*ها*'), [{ text: 'سرویس' }, { text: 'ها', italic: true }]);
assert.deepEqual(one('**a*b***'), [{ text: 'a', bold: true }, { text: 'b', bold: true, italic: true }]);
assert.deepEqual(one('**a***b*'), [{ text: 'a', bold: true }, { text: 'b', italic: true }]);
assert.deepEqual(parseRichText('x\n- a\n- b\n1. c\n\n-5 degrees').map((b) => b.type), ['line', 'ul', 'ol', 'line', 'line']);
const [table, after] = parseRichText('| a | **b** |\n|:--|--:|\n| x \\| y | |\n| one |\nend');
assert.deepEqual(table, { type: 'table', head: [[{ text: 'a' }], [{ text: 'b', bold: true }]], rows: [[[{ text: 'x | y' }], []], [[{ text: 'one' }], []]] });
assert.equal(after.type, 'line');
assert.deepEqual(parseRichText('a | b\n--- | ---').map((b) => b.type), ['table']);
assert.deepEqual(parseRichText('a | b\nc | d\n| - |').map((b) => b.type), ['line', 'line', 'line']);
assert.equal(plainText('| a | b |\n| --- | --- |\n| 1 | 2 |'), 'a | b\n1 | 2');
assert.equal(plainText('**x** [y](https://a.com)\n- a\n1. b\n2. c'), 'x y\n• a\n1. b\n2. c');
// A long line of stars must not stall the page.
const start = Date.now(); one('**a '.repeat(3000)); assert.ok(Date.now() - start < 1500);
console.log('Rich text checks passed');
