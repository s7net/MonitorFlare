import { Fragment, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CodeSimpleIcon, LinkSimpleIcon, TextBIcon, TextItalicIcon } from '@phosphor-icons/react';
import { ALERT_TEMPLATES, ALERT_VARIABLES, isReadyMade, sampleAlert, telegramMarkdown, type AlertKind, type AlertVariable } from '../../../src/shared/alert-text';
import { alertButtons, alertHtml } from '../../../src/modules/notifications/providers/telegram';
import type { Settings } from '../types';
import { isFa, lang, t } from '../i18n';

const MEANING: Record<AlertVariable, string> = {
  service_name: 'Service name', service_url: 'Address', status_code: 'Status code', response_time: 'Response time, in milliseconds',
  error: 'Error text', check_type: 'Check type', region: 'Check region', time: 'Time of the alert',
};
const known = (name: string) => (ALERT_VARIABLES as readonly string[]).includes(name);
const TOKEN = /({{\s*\w+\s*}}|\[[^\]\n]*\]\([^)\n]*\)|[*_`])/;

/** Colors only: a bold or padded piece would no longer sit under the textarea's own letters. */
function colored(text: string): ReactNode {
  return text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part;
    const name = part.match(/^{{\s*(\w+)\s*}}$/)?.[1];
    return <span key={i} className={name ? (known(name) ? 'mf-var' : 'mf-var-bad') : 'text-kumo-subtle opacity-60'}>{part}</span>;
  });
}

const TOOL = 'grid size-9 cursor-pointer place-items-center rounded-md text-kumo-subtle transition-colors hover:bg-kumo-fill hover:text-kumo-default focus-visible:outline-2';
const TEXT = 'm-0 min-h-[17rem] w-full px-4 py-3.5 text-[15px] leading-7 whitespace-pre-wrap [overflow-wrap:anywhere] text-start';
const MENU = 264;

/** A text box that colors {{variables}} and offers them once `{{` is typed; they can be clicked or dragged in too. */
function CodeBox({ label, value, samples, onChange }: { label: string; value: string; samples: Record<AlertVariable, string>; onChange: (text: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  // Where the `{{` being typed starts, what follows it, and where the list opens.
  const [typing, setTyping] = useState<{ start: number; word: string; left: number; top?: number; bottom?: number }>();
  const [active, setActive] = useState(0);
  const mirror = useRef<HTMLPreElement>(null);
  const options = typing ? ALERT_VARIABLES.filter((name) => name.includes(typing.word.toLowerCase())) : [];

  // The browser's own insert keeps Ctrl+Z working.
  const insert = (text: string, from?: number, to?: number) => {
    const el = box.current!;
    el.focus();
    if (from !== undefined) el.setSelectionRange(from, to ?? from);
    if (!document.execCommand('insertText', false, text)) {
      el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
      onChange(el.value);
    }
    setTyping(undefined);
  };
  const wrap = (before: string, after = before) => {
    const { selectionStart: from, selectionEnd: to, value: text } = box.current!;
    insert(before + text.slice(from, to) + after);
    box.current!.setSelectionRange(from + before.length, to + before.length);
  };
  const pick = (name: string) => {
    const el = box.current!;
    const rest = el.value.slice(el.selectionStart).match(/^\w*\s*}}/)?.[0].length ?? 0;
    insert(`{{${name}}}`, typing!.start, el.selectionStart + rest);
  };
  const look = (el: HTMLTextAreaElement) => {
    const found = el.value.slice(0, el.selectionStart).match(/{{\s*(\w*)$/);
    setActive(0);
    if (!found) return setTyping(undefined);
    const start = found.index!;
    // After the colored copy has the new text, its letters tell where the caret is.
    requestAnimationFrame(() => {
      const walker = document.createTreeWalker(mirror.current!, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode() as Text | null, at = start;
      while (node && at >= node.length) { at -= node.length; node = walker.nextNode() as Text | null; }
      if (!node) return;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect = range.getBoundingClientRect(), home = mirror.current!.getBoundingClientRect();
      setTyping({
        start, word: found[1],
        left: Math.max(8, Math.min(home.width - MENU - 8, rect.left - home.left - (rect.left - home.left > home.width / 2 ? MENU - 24 : 0))),
        ...(rect.bottom - home.top + 230 > home.height ? { bottom: home.bottom - rect.top + 6 } : { top: rect.bottom - home.top + 6 }),
      });
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (typing && options.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length); }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return pick(options[active]); }
      if (e.key === 'Escape') { e.preventDefault(); return setTyping(undefined); }
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    // By the key's place, so it also works on a Persian keyboard.
    if (e.code === 'KeyB') { e.preventDefault(); wrap('*'); }
    if (e.code === 'KeyI') { e.preventDefault(); wrap('_'); }
  };

  const tools: [string, ReactNode, () => void][] = [
    ['Bold', <TextBIcon size={18} />, () => wrap('*')],
    ['Italic', <TextItalicIcon size={18} />, () => wrap('_')],
    ['Code', <CodeSimpleIcon size={18} />, () => wrap('`')],
    ['Link', <LinkSimpleIcon size={18} />, () => wrap('[', '](https://)')],
  ];
  // One direction for the whole box: a Persian line that starts with a variable is still Persian.
  const dir = /[\u0600-\u06ff]/.test(value) || (!value && isFa) ? 'rtl' : 'ltr';
  return (
    <>
      <div className="rounded-lg border border-kumo-line bg-kumo-base focus-within:border-kumo-contrast">
        <div role="toolbar" aria-label={t('Formatting')} className="flex items-center gap-0.5 border-b border-kumo-line p-1">
          {tools.map(([name, icon, run]) => (
            <button key={name} type="button" className={TOOL} aria-label={t(name)} title={t(name)} onMouseDown={(e) => e.preventDefault()} onClick={run}>{icon}</button>
          ))}
          <span className="ms-auto px-2.5 text-[13px] text-kumo-subtle max-sm:hidden">{t('Type {{ to pick a variable')}</span>
        </div>
        <div className="relative">
          <pre ref={mirror} aria-hidden="true" dir={dir} className={`${TEXT} font-sans`}>{colored(value)}{'\n'}</pre>
          <textarea
            ref={box} dir={dir} aria-label={label} spellCheck={false} maxLength={4000} value={value}
            aria-autocomplete="list" aria-expanded={!!options.length} aria-controls="mf-variables" aria-activedescendant={options.length ? `mf-variable-${options[active]}` : undefined}
            placeholder={t('Empty: the ready-made text is sent.')}
            className={`${TEXT} absolute inset-0 h-full resize-none overflow-hidden border-0 bg-transparent font-sans text-transparent caret-kumo-contrast outline-none placeholder:text-kumo-subtle selection:bg-blue-500/25 selection:text-transparent`}
            onChange={(e) => { onChange(e.target.value); look(e.target); }}
            onKeyDown={onKeyDown} onBlur={() => setTyping(undefined)} onClick={() => setTyping(undefined)}
          />
          {typing && options.length > 0 && (
            <ul id="mf-variables" role="listbox" aria-label={t('Variables')} style={{ left: typing.left, top: typing.top, bottom: typing.bottom, width: MENU }}
              className="absolute z-10 m-0 max-h-55 list-none overflow-y-auto rounded-lg border border-kumo-line bg-kumo-base p-1 shadow-lg">
              {options.map((name, i) => (
                <li key={name} id={`mf-variable-${name}`} role="option" aria-selected={i === active}
                  ref={(el) => { if (i === active) el?.scrollIntoView({ block: 'nearest' }); }}
                  onMouseDown={(e) => { e.preventDefault(); pick(name); }}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm hover:bg-kumo-fill/60 aria-selected:bg-kumo-fill">
                  <span className="truncate">{t(MEANING[name])}</span><bdi dir="ltr" className="mf-var text-[13px]">{name}</bdi>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="order-3 grid gap-2 lg:order-none lg:col-start-1">
        <h3 className="text-sm font-medium">{t('Variables')} <span className="font-normal text-kumo-subtle">{t('click one or drag it into the text')}</span></h3>
        <div className="grid gap-px overflow-hidden rounded-lg border border-kumo-line bg-kumo-line sm:grid-cols-2">
          {ALERT_VARIABLES.map((name) => (
            <button key={name} type="button" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', `{{${name}}}`)}
              onClick={() => insert(`{{${name}}}`)}
              className="grid min-w-0 cursor-pointer gap-0.5 bg-kumo-base px-3 py-2 text-start transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:-outline-offset-2">
              <span className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{t(MEANING[name])}</span><bdi dir="ltr" className="mf-var text-[13px]">{name}</bdi></span>
              <bdi className="truncate text-[13px] text-kumo-subtle">{samples[name]}</bdi>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The message as Telegram shows it, made by the code that sends it. */
function Preview({ kind, message, reply, brand, site }: { kind: AlertKind; message: ReturnType<typeof sampleAlert>; reply?: string; brand: string; site?: string }) {
  const parts = message.card ? undefined : telegramMarkdown(message.text);
  const buttons = alertButtons(site, 'preview', 'https://example.com');
  return (
    <div className="grid gap-2" aria-label={t('Preview')} role="group">
      <div className="mf-tg grid gap-1 rounded-xl p-3 sm:p-4" key={kind}>
        <div className="grid gap-2 rounded-xl rounded-es-sm bg-(--tg-bubble) px-3.5 py-2.5 text-[15px] leading-7">
          <bdi className="text-sm font-semibold text-(--tg-link)">{brand}</bdi>
          {reply && <div className="truncate rounded border-s-3 border-(--tg-link) bg-(--tg-link)/10 px-2.5 py-1 text-[13px]">{reply}</div>}
          {message.card
            // Every value in it is escaped by alertHtml().
            ? <div dir="rtl" className="mf-tg-card" dangerouslySetInnerHTML={{ __html: alertHtml(message.card) }} />
            : <div dir="auto" className="text-start whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
                {!parts ? message.text : parts.map(({ text, as, url }, i) =>
                  as === 'bold' ? <strong key={i} className="font-semibold">{text}</strong>
                    : as === 'italic' ? <em key={i}>{text}</em>
                    : as === 'code' ? <code key={i} dir="auto">{text}</code>
                    : as === 'pre' ? <pre key={i} dir="ltr" className="my-1 overflow-x-auto rounded-md bg-(--tg-link)/10 px-3 py-2 text-[13px]">{text}</pre>
                    : as === 'link' ? <span key={i} title={url} className="text-(--tg-link) underline">{text}</span>
                    : <Fragment key={i}>{text}</Fragment>)}
              </div>}
        </div>
        {buttons.map((row, i) => (
          <div key={i} className="flex gap-1">
            {row.map((b) => <span key={b.text} className="flex-1 truncate rounded-lg bg-(--tg-button) px-3 py-2 text-center text-sm font-medium">{b.text}</span>)}
          </div>
        ))}
      </div>
    </div>
  );
}

const KINDS: [AlertKind, string][] = [['down', 'Service down'], ['recovery', 'Service recovered']];

export function TemplateEditor({ value, onChange, settings }: { value: Record<AlertKind, string>; onChange: (kind: AlertKind, text: string) => void; settings: Settings }) {
  const [kind, setKind] = useState<AlertKind>('down');
  const ready = ALERT_TEMPLATES[lang];
  // The same name the Worker signs with, see brandOf().
  const brand = settings.brandNameFa?.trim() || settings.brandName?.trim() || 'MonitorFlare';
  const text = (k: AlertKind) => value[k].trim() ? value[k] : ready[k];
  const down = text('down'), current = text(kind);
  const message = useMemo(() => sampleAlert(kind, current, lang, brand), [kind, current, brand]);
  const reply = useMemo(() => {
    if (kind === 'down') return undefined;
    const first = sampleAlert('down', down, lang, brand);
    return first.card?.title ?? (telegramMarkdown(first.text)?.map((p) => p.text).join('') ?? first.text).trim().split('\n')[0];
  }, [kind, down, brand]);
  const unknown = [...new Set([...current.matchAll(/{{\s*(\w+)\s*}}/g)].map((m) => m[1]))].filter((name) => !known(name));
  const open = !message.card && !telegramMarkdown(message.text);

  return (
    <div className="grid gap-5">
      <div role="tablist" aria-label={t('Messages')} className="flex gap-5 border-b border-kumo-line">
        {KINDS.map(([k, name]) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
            className="-mb-px cursor-pointer border-b-2 border-transparent pb-2.5 text-[15px] text-kumo-subtle transition-colors hover:text-kumo-default focus-visible:outline-2 aria-selected:border-kumo-contrast aria-selected:font-medium aria-selected:text-kumo-default">{t(name)}</button>
        ))}
      </div>
      <div role="tabpanel" className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        <CodeBox key={kind} label={t(kind === 'down' ? 'Service down' : 'Service recovered')} value={value[kind]} samples={message.values} onChange={(v) => onChange(kind, v)} />
        <div className="grid gap-3 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <div className="flex h-9 items-center justify-between gap-3">
            <h3 className="text-sm font-medium">{t('Preview in Telegram')}</h3>
            <span className="rounded-md bg-kumo-fill px-2 py-1 text-[13px]">{t(isReadyMade(current) ? 'Ready-made card' : 'Your own text')}</span>
          </div>
          <Preview kind={kind} message={message} reply={reply} brand={brand} site={settings.baseUrl} />
          <div role="status" className="grid gap-1.5 text-sm">
            {unknown.length > 0 && <p className="text-kumo-danger">{t('Unknown variable, sent as it is written:')} <bdi dir="ltr">{unknown.map((n) => `{{${n}}}`).join(' ')}</bdi></p>}
            {open && <p className="text-kumo-danger">{t('A *, _, ` or [ is not closed, so Telegram gets the text without formatting.')}</p>}
          </div>
          <p className="text-sm text-kumo-subtle">{t(message.card
            ? 'With the ready-made text, Telegram gets this card. Change one letter and your own text is sent instead.'
            : 'Your own text is sent as you see it here. For the card, put the default messages back.')}</p>
        </div>
      </div>
    </div>
  );
}
