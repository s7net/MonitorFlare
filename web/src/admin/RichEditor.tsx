import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@cloudflare/kumo';
import { LinkIcon, ListBulletsIcon, ListNumbersIcon, TextBIcon, TextItalicIcon } from '@phosphor-icons/react';
import { RICH_TEXT, RichTextBody } from '../components/RichText';
import { t } from '../i18n';

type Style = { bold?: boolean; italic?: boolean; href?: string };
type Run = Style & { text: string };

/** What is on screen as the text that is stored; see src/shared/rich-text.ts. */
function serialize(root: Node): string {
  // Neighbours with the same style are joined first, or two bold pieces would give ****.
  const runs: Run[] = [];
  const add = (text: string, { bold, italic, href }: Style = {}) => {
    const last = runs[runs.length - 1];
    if (last && last.bold === bold && last.italic === italic && last.href === href) last.text += text;
    else if (text) runs.push({ text, bold, italic, href });
  };
  const line = () => { if (runs.length && !runs[runs.length - 1].text.endsWith('\n')) add('\n'); };
  function walk(n: Node, style: Style) {
    if (n.nodeType === Node.TEXT_NODE) return add((n.nodeValue ?? '').replace(/[\u00a0\n]/g, ' '), style);
    if (!(n instanceof HTMLElement)) return;
    const tag = n.tagName;
    const into = (next: Style) => n.childNodes.forEach((c) => walk(c, next));
    // A line break inside a list item would end the list.
    if (tag === 'BR') { if (n.closest('li')) { if (n.nextSibling) add(' ', style); } else add('\n'); }
    else if (tag === 'B' || tag === 'STRONG') into({ ...style, bold: true });
    else if (tag === 'I' || tag === 'EM') into({ ...style, italic: true });
    else if (tag === 'A') {
      const href = (n.getAttribute('href') ?? '').replace(/\(/g, '%28').replace(/\)/g, '%29');
      into(/^https?:\/\/\S+$/.test(href) ? { ...style, href } : style);
    } else if (tag === 'UL' || tag === 'OL') {
      line();
      let i = 0;
      for (const li of n.children) if (li.textContent?.trim()) { line(); add(tag === 'UL' ? '- ' : `${++i}. `); walk(li, style); line(); }
    } else if ((tag === 'DIV' || tag === 'P') && !n.closest('li')) { line(); into(style); line(); }
    else into(style);
  }
  root.childNodes.forEach((n) => walk(n, {}));
  // Link outside, then bold, then italic; marks hold no spaces at their ends.
  const wrap = (text: string, before: string, after: string) => text.replace(/^(\s*)(.*?)(\s*)$/, (_, a, b, c) => (b ? a + before + b + after + c : text));
  const write = (parts: Run[], [key, ...rest]: (keyof Style)[]): string => {
    if (!key) return parts.map((p) => p.text).join('');
    let out = '';
    for (let i = 0, j = 0; i < parts.length; i = j) {
      const value = parts[i][key];
      while (j < parts.length && parts[j][key] === value) j++;
      const group = parts.slice(i, j);
      const plain = group.map((p) => p.text).join('').trim();
      const inner = write(group, rest);
      out += !value || (key === 'href' && plain === value) ? inner
        : key === 'href' ? wrap(inner.replace(/[[\]]/g, ' '), '[', `](${value})`) : wrap(inner, key === 'bold' ? '**' : '*', key === 'bold' ? '**' : '*');
    }
    return out;
  };
  const lines: Run[][] = [[]];
  for (const r of runs) r.text.split('\n').forEach((text, i) => { if (i) lines.push([]); lines[lines.length - 1].push({ ...r, text }); });
  return lines.map((l) => write(l, ['href', 'bold', 'italic'])).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const run = (command: string, value?: string) => document.execCommand(command, false, value);
const TOOLS: [command: string, label: string, icon: ReactNode][] = [
  ['bold', t('Bold'), <TextBIcon size={18} />],
  ['italic', t('Italic'), <TextItalicIcon size={18} />],
  ['insertUnorderedList', t('Bulleted list'), <ListBulletsIcon size={18} />],
  ['insertOrderedList', t('Numbered list'), <ListNumbersIcon size={18} />],
];
const TOOL = 'grid size-9 cursor-pointer place-items-center rounded-md text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default focus-visible:outline-2 aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse';

/**
 * A small word processor on the browser's own editing, which brings undo, lists and Ctrl+B with it.
 * It owns its text after mounting: give it a new `key` to load another one.
 */
export function RichEditor({ label, initial, ready, placeholder, optional, autoFocus, onChange }: {
  label: string; initial: string; ready?: string; placeholder?: string; optional?: boolean; autoFocus?: boolean; onChange: (text: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // React renders the first text once; what is typed after that belongs to the browser.
  const [first] = useState(initial);
  const [empty, setEmpty] = useState(!initial);
  const [on, setOn] = useState<string[]>([]);
  // The selection a link will go on, kept while its address is typed.
  const [link, setLink] = useState<{ range: Range; old: HTMLAnchorElement | null } | null>(null);
  const [href, setHref] = useState('');

  useEffect(() => {
    run('defaultParagraphSeparator', 'div');
    if (autoFocus) {
      box.current!.focus({ preventScroll: true });
      document.getSelection()?.selectAllChildren(box.current!);
      document.getSelection()?.collapseToEnd();
    }
    const track = () => {
      if (!box.current?.contains(document.getSelection()?.anchorNode ?? null)) return;
      setOn(TOOLS.map(([command]) => command).filter((command) => document.queryCommandState(command)));
    };
    document.addEventListener('selectionchange', track);
    return () => document.removeEventListener('selectionchange', track);
  }, []);

  const changed = () => {
    const el = box.current!;
    const text = serialize(el);
    setEmpty(!text && !el.querySelector('li'));
    onChange(text);
  };
  const apply = (command: string, value?: string) => { box.current?.focus(); run(command, value); changed(); };

  const openLink = () => {
    const el = box.current!;
    const selection = document.getSelection()!;
    if (!el.contains(selection.anchorNode)) { el.focus(); selection.selectAllChildren(el); selection.collapseToEnd(); }
    const node = selection.anchorNode;
    const old = (node instanceof Element ? node : node?.parentElement)?.closest('a') ?? null;
    setHref(old?.getAttribute('href') ?? '');
    setLink({ range: selection.getRangeAt(0).cloneRange(), old });
  };
  const saveLink = () => {
    if (!link) return;
    const typed = href.trim();
    const url = typed && !/^https?:\/\//i.test(typed) ? `https://${typed}` : typed;
    if (url && !URL.canParse(url)) return;
    box.current!.focus();
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(link.range);
    if (link.old) selection.selectAllChildren(link.old);
    if (!url) run('unlink');
    else if (selection.isCollapsed) { run('insertText', url); }
    else run('createLink', url);
    selection.collapseToEnd();
    setLink(null);
    changed();
  };

  const insertReady = () => {
    const el = box.current!;
    el.focus();
    const selection = document.getSelection()!;
    selection.selectAllChildren(el);
    if (!empty) selection.collapseToEnd();
    run('insertText', (empty ? '' : '\n') + ready);
    changed();
  };

  return (
    <div className="grid min-w-0 rounded-xl border border-kumo-line bg-kumo-base transition-colors focus-within:border-kumo-contrast">
      <div role="toolbar" aria-label={t('Formatting')} className="flex flex-wrap items-center gap-1 border-b border-kumo-line p-1.5">
        {TOOLS.map(([command, name, icon]) => (
          // The mouse must not take the selection away from the text.
          <button key={command} type="button" title={name} aria-label={name} aria-pressed={on.includes(command)} className={TOOL}
            onMouseDown={(e) => e.preventDefault()} onClick={() => apply(command)}>{icon}</button>
        ))}
        <button type="button" title={t('Link')} aria-label={t('Link')} aria-pressed={!!link} className={TOOL}
          onMouseDown={(e) => e.preventDefault()} onClick={() => (link ? setLink(null) : openLink())}><LinkIcon size={18} /></button>
        {ready && <Button type="button" size="sm" variant="ghost" className="ms-auto" onClick={insertReady}>{t('Insert a ready text')}</Button>}
      </div>
      {link && (
        <div className="flex items-center gap-2 border-b border-kumo-line p-2">
          <input autoFocus dir="ltr" aria-label={t('Link address')} placeholder="https://example.com" value={href} onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveLink(); } else if (e.key === 'Escape') { e.stopPropagation(); setLink(null); box.current?.focus(); } }}
            className="h-9 min-w-0 flex-1 rounded-md bg-kumo-fill/60 px-3 text-sm outline-none focus:bg-kumo-fill" />
          <Button type="button" size="sm" onClick={saveLink}>{href.trim() || !link.old ? t('Add link') : t('Remove link')}</Button>
        </div>
      )}
      <div className="relative">
        {empty && <p aria-hidden className="pointer-events-none absolute inset-x-0 top-0 px-4 py-3.5 text-[15px] leading-7 text-kumo-subtle">{placeholder ?? t('Write what happened and what you are doing about it…')}</p>}
        <div ref={box} role="textbox" aria-multiline aria-label={label} aria-required={!optional} dir={empty ? undefined : 'auto'} contentEditable suppressContentEditableWarning
          className={`max-h-[28rem] min-h-48 overflow-y-auto px-4 py-3.5 text-[15px] leading-7 outline-none ${RICH_TEXT}`}
          onInput={changed}
          onPaste={(e) => { e.preventDefault(); run('insertText', e.clipboardData.getData('text/plain')); }}
          onDrop={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            // By key position, so it works on a Persian keyboard too.
            const command = { KeyB: 'bold', KeyI: 'italic' }[e.code];
            if (command) { e.preventDefault(); apply(command); }
            else if (e.code === 'KeyK') { e.preventDefault(); openLink(); }
            else if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('form')?.requestSubmit(); }
          }}>
          <RichTextBody text={first} />
        </div>
      </div>
      <p className="border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle max-sm:hidden"><bdi>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}+B</bdi> {t('Bold')} · <bdi>+I</bdi> {t('Italic')} · <bdi>+K</bdi> {t('Link')} · <bdi>+Enter</bdi> {t('Save')}</p>
    </div>
  );
}
