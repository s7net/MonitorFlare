// The text of announcement updates: plain text with a little Markdown. Never HTML, so the page builds every element itself.
export type Inline = { text: string; bold?: boolean; italic?: boolean; href?: string };
export type Block = { type: 'line'; inline: Inline[] } | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] };

// No lookbehind: older Safari cannot read a script that has one.
const TOKEN = /\*\*(?=\S)((?:[^*]|\*[^*]+\*)+)\*\*|\*([^\s*](?:[^*]*?[^\s*])?)\*|\[([^\]]+)\]\((https?:\/\/[^\s()]+)\)|https?:\/\/[^\s<>()]*[^\s<>().,;:!?*،؛؟]/g;

export function parseInline(line: string, style: Omit<Inline, 'text'> = {}): Inline[] {
  const out: Inline[] = [];
  const add = (text: string) => { if (text) out.push({ ...style, text }); };
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    const [whole, bold, italic, label, href] = m;
    if (bold && /\s$/.test(bold)) continue;
    // 2*3*4 is a sum, not italic.
    if (italic && (/\p{N}/u.test(line[m.index - 1] ?? '') || /\p{N}/u.test(line[m.index + whole.length] ?? ''))) continue;
    add(line.slice(at, m.index));
    if (bold) out.push(...parseInline(bold, { ...style, bold: true }));
    else if (italic) out.push(...parseInline(italic, { ...style, italic: true }));
    else if (href) out.push(...parseInline(label, { ...style, href }).map((i) => ({ ...i, href })));
    else out.push({ ...style, text: whole, href: style.href ?? whole });
    at = m.index + whole.length;
  }
  add(line.slice(at));
  return out;
}

/** The cells of a Markdown table row; \| is a bar inside a cell. */
function cells(line: string): string[] {
  const out = [''];
  for (const part of line.trim().replace(/^\|/, '').match(/\\\||[^|\\]+|\\|\|/g) ?? []) {
    if (part === '|') out.push('');
    else out[out.length - 1] += part === '\\|' ? '|' : part;
  }
  if (out.length > 1 && !out[out.length - 1].trim()) out.pop();
  return out.map((c) => c.trim());
}

export function parseRichText(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (line.includes('|') && lines[n + 1]?.includes('|')) {
      const head = cells(line);
      const rule = cells(lines[n + 1]);
      if (rule.length === head.length && rule.every((c) => /^:?-+:?$/.test(c))) {
        const rows: Inline[][][] = [];
        for (n += 2; lines[n]?.includes('|'); n++) {
          const row = cells(lines[n]);
          rows.push(head.map((_, i) => parseInline(row[i] ?? '')));
        }
        n--;
        blocks.push({ type: 'table', head: head.map((c) => parseInline(c)), rows });
        continue;
      }
    }
    const item = line.match(/^\s*(?:([-•])|[0-9۰-۹]{1,2}[.)])\s+(\S.*)$/);
    if (!item) { blocks.push({ type: 'line', inline: parseInline(line) }); continue; }
    const type = item[1] ? 'ul' : 'ol';
    const last = blocks[blocks.length - 1];
    if (last?.type === type) last.items.push(parseInline(item[2]));
    else blocks.push({ type, items: [parseInline(item[2])] });
  }
  return blocks;
}

/** Without the marks, for one-line previews, push alerts and RSS. */
export function plainText(text: string): string {
  const flat = (inline: Inline[]) => inline.map((i) => i.text).join('');
  return parseRichText(text).map((b) => b.type === 'line' ? flat(b.inline)
    : b.type === 'table' ? [b.head, ...b.rows].map((row) => row.map(flat).join(' | ')).join('\n')
    : b.items.map((item, i) => `${b.type === 'ul' ? '•' : `${i + 1}.`} ${flat(item)}`).join('\n')).join('\n');
}
