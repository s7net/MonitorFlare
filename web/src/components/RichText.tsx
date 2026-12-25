import type { ReactNode } from 'react';
import { parseRichText, type Inline } from '../../../src/shared/rich-text';

const inline = (parts: Inline[]): ReactNode => parts.map((p, i) => {
  let node: ReactNode = p.text;
  if (p.italic) node = <em>{node}</em>;
  if (p.bold) node = <strong>{node}</strong>;
  return p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow">{node}</a> : <span key={i}>{node}</span>;
});

export const RICH_TEXT = 'break-words [&_a]:underline [&_a]:underline-offset-4 [&_b]:font-semibold [&_strong]:font-semibold [&_ul]:my-1 [&_ul]:list-disc [&_ul]:ps-6 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:ps-6'
  + ' [&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_th]:min-w-20 [&_th]:border [&_th]:border-current/20 [&_th]:bg-current/5 [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-start [&_th]:align-top [&_th]:font-semibold [&_td]:border [&_td]:border-current/20 [&_td]:px-3 [&_td]:py-1.5 [&_td]:text-start [&_td]:align-top';

// Each cell reads in its own direction, while the whole column keeps one side.
const cell = (parts: Inline[]) => (parts.length ? <span className="[unicode-bidi:plaintext]">{inline(parts)}</span> : <br />);

/** The parts of an update as elements; an empty line keeps its height. */
export function RichTextBody({ text }: { text: string }) {
  return <>{parseRichText(text).map((b, i) => b.type === 'line'
    ? <div key={i}>{b.inline.length ? inline(b.inline) : <br />}</div>
    : b.type === 'table' ? (
      <div key={i} className="overflow-x-auto">
        <table>
          <thead><tr>{b.head.map((c, n) => <th key={n} scope="col">{cell(c)}</th>)}</tr></thead>
          <tbody>{b.rows.map((row, r) => <tr key={r}>{row.map((c, n) => <td key={n}>{cell(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    ) : b.type === 'ul' ? <ul key={i}>{b.items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ul>
      : <ol key={i}>{b.items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ol>)}</>;
}

export function RichText({ text, className = '' }: { text: string; className?: string }) {
  // min-w-0: in a grid a wide table would stretch the page instead of scrolling in its own box.
  return <div dir="auto" className={`min-w-0 ${RICH_TEXT} ${className}`}><RichTextBody text={text} /></div>;
}
