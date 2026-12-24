import type { ReactNode } from 'react';
import { parseRichText, type Inline } from '../../../src/shared/rich-text';

const inline = (parts: Inline[]): ReactNode => parts.map((p, i) => {
  let node: ReactNode = p.text;
  if (p.italic) node = <em>{node}</em>;
  if (p.bold) node = <strong>{node}</strong>;
  return p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow">{node}</a> : <span key={i}>{node}</span>;
});

export const RICH_TEXT = 'break-words [&_a]:underline [&_a]:underline-offset-4 [&_b]:font-semibold [&_strong]:font-semibold [&_ul]:my-1 [&_ul]:list-disc [&_ul]:ps-6 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:ps-6';

/** The parts of an update as elements; an empty line keeps its height. */
export function RichTextBody({ text }: { text: string }) {
  return <>{parseRichText(text).map((b, i) => b.type === 'line'
    ? <div key={i}>{b.inline.length ? inline(b.inline) : <br />}</div>
    : b.type === 'ul' ? <ul key={i}>{b.items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ul>
      : <ol key={i}>{b.items.map((item, n) => <li key={n}>{inline(item)}</li>)}</ol>)}</>;
}

export function RichText({ text, className = '' }: { text: string; className?: string }) {
  return <div dir="auto" className={`${RICH_TEXT} ${className}`}><RichTextBody text={text} /></div>;
}
