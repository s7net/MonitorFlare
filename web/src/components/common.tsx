import { useState } from 'react';
import { CaretLeftIcon, CaretRightIcon, DesktopIcon, MoonIcon, SunIcon, TranslateIcon } from '@phosphor-icons/react';
import type { HealthCheck } from '../types';
import { useTheme, type ThemeMode } from '../theme';
import { locale, ms, num, phrases } from '../format';
import { isFa, setLang, t } from '../i18n';

const NEXT: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const ICON = { system: DesktopIcon, light: SunIcon, dark: MoonIcon };

/** Brand from the last visit, so a refresh doesn't flash the default name and logo before settings load. */
export interface Brand { brandName: string; brandNameFa?: string; brandLogoUrl?: string; brandColor?: string }
export function cachedBrand(): Brand | null {
  try { return JSON.parse(localStorage.getItem('mf-brand') || 'null'); } catch { return null; }
}
export function rememberBrand(s: Brand) {
  localStorage.setItem('mf-brand', JSON.stringify({ brandName: s.brandName, brandNameFa: s.brandNameFa, brandLogoUrl: s.brandLogoUrl, brandColor: s.brandColor }));
}

/** Switches between Persian and English; the label names the other language in that language. */
export const langLabel = isFa ? 'English' : 'فارسی';
export const switchLang = () => setLang(isFa ? 'en' : 'fa');

export function LangToggle({ className }: { className: string }) {
  return <button type="button" className={className} onClick={switchLang} title={langLabel} aria-label={langLabel}><TranslateIcon size={16} /></button>;
}

export function useThemeToggle() {
  const [mode, setMode] = useTheme();
  return { Icon: ICON[mode], title: `Theme: ${mode}`, label: `Theme: ${mode}. Switch to ${NEXT[mode]}`, onClick: () => setMode(NEXT[mode]) };
}

export function ThemeToggle({ className }: { className: string }) {
  const { Icon, title, label, onClick } = useThemeToggle();
  return <button type="button" className={className} title={title} aria-label={label} onClick={onClick}><Icon size={16} /></button>;
}

const timestampFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

export function formatTime(value?: string | number | Date | null) {
  if (!value) return t('Never');
  const date = new Date(value);
  return Number.isNaN(+date) ? t('Never') : timestampFormat.format(date);
}

export function timeAgo(value?: string | number | Date | null) {
  if (!value) return isFa ? 'هرگز' : 'never';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return phrases.ago(seconds, 's');
  if (seconds < 3600) return phrases.ago(Math.round(seconds / 60), 'm');
  if (seconds < 86400) return phrases.ago(Math.round(seconds / 3600), 'h');
  return phrases.ago(Math.round(seconds / 86400), 'd');
}

/** A strip of bars as one control: click a bar or move with the arrow keys; `text` describes the chosen one. */
export function BarStrip({ label, count, selected, onSelect, text, className, children }: {
  label: string; count: number; selected: number | null; onSelect: (i: number | null) => void; text: (i: number) => string; className: string; children: React.ReactNode;
}) {
  const at = selected ?? count - 1;
  const MOVE: Record<string, number | null> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: count - 1, Escape: null };
  return (
    <div role="slider" tabIndex={0} dir="ltr" aria-label={label} aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={at} aria-valuetext={text(at)}
      className={`${className} rounded-[2px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current`}
      onKeyDown={(e) => {
        if (!(e.key in MOVE)) return;
        e.preventDefault();
        const next = MOVE[e.key];
        onSelect(next === null ? null : Math.max(0, Math.min(count - 1, next)));
      }}>
      {children}
    </div>
  );
}

/** One bar per check (or quarter-hour), oldest on the left; empty slots pad to `slots` so rows line up. */
export function UptimeBars({ checks, slots = 90 }: { checks: HealthCheck[]; slots?: number }) {
  const [selected, select] = useState<string>();
  const recent = checks.slice(0, slots).reverse();
  const index = recent.findIndex((c) => c.id === selected);
  const padding = Math.max(0, slots - recent.length);
  const text = (c?: HealthCheck) => (c ? `${formatTime(c.timestamp)} · ${c.status} · ${ms(c.responseTime)}${c.error ? ` · ${c.error}` : ''}` : t('No data'));
  return (
    <>
    <BarStrip label={t('Last 24 hours')} count={Math.max(1, recent.length)} selected={index < 0 ? null : index} text={(i) => text(recent[i])}
      onSelect={(i) => select(i === null ? undefined : recent[i]?.id)} className="flex h-8 items-stretch gap-px">
      {Array.from({ length: padding }, (_, i) => (
        <span key={`p${i}`} className="flex-1 rounded-sm bg-kumo-fill" />
      ))}
      {recent.map((c) => (
        <span key={c.id} title={text(c)} onClick={() => select(selected === c.id ? undefined : c.id)}
          className={`flex-1 cursor-pointer rounded-sm ${c.status === 'healthy' ? 'bg-[#129578]' : 'bg-kumo-danger'} ${selected === c.id ? 'outline-2 outline-offset-1 outline-current' : ''}`} />
      ))}
    </BarStrip>
    {index >= 0 && <p role="status" className="mt-2 text-xs">{text(recent[index])}</p>}
    </>
  );
}

/** Response-time line chart drawn as plain SVG (the Kumo chart pulls in ECharts, ~1 MB). */
export function LatencyChart({ checks }: { checks: HealthCheck[] }) {
  const points = checks.slice(0, 96).reverse();
  if (points.length < 2) {
    return <p className="py-10 text-center text-sm text-kumo-subtle">{t('Not enough checks yet to draw a chart.')}</p>;
  }
  const width = 800;
  const height = 160;
  const max = Math.max(...points.map((c) => c.responseTime), 1);
  const x = (i: number) => (i / (points.length - 1)) * width;
  const y = (v: number) => height - (v / max) * (height - 8) - 4;
  const line = points.map((c, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(c.responseTime).toFixed(1)}`).join(' ');
  return (
    <div className="grid gap-1.5" dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" className="h-40 w-full" aria-label={t('Response time chart')}>
        <path d={`${line} L${width},${height} L0,${height} Z`} className="fill-[#129578]/10" />
        <path d={line} fill="none" vectorEffect="non-scaling-stroke" strokeWidth={2} className="stroke-[#129578]" />
        {points.map((c, i) =>
          c.status === 'unhealthy' ? <circle key={c.id} cx={x(i)} cy={y(c.responseTime)} r={4} className="fill-kumo-danger" /> : null,
        )}
      </svg>
      <div className="flex justify-between text-xs text-kumo-subtle">
        <span>{formatTime(points[0].timestamp)}</span>
        <span>{phrases.peak(max)}</span>
        <span>{formatTime(points[points.length - 1].timestamp)}</span>
      </div>
    </div>
  );
}

/** Page of a list, clamped so a shrinking list never leaves you on an empty page. */
export function usePage<T>(items: T[], perPage = 10) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const current = Math.min(page, pages);
  return { page: current, pages, setPage, slice: items.slice((current - 1) * perPage, current * perPage) };
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  // Back to the top of the list, not the page, so a list low on the page stays in view.
  const go = (p: number, from: HTMLElement) => { onPage(p); from.closest('section, ul, div')?.parentElement?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const btn = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-kumo-line px-3 text-sm text-kumo-default transition-colors hover:bg-kumo-fill disabled:cursor-not-allowed disabled:opacity-40';
  return <nav aria-label={t('Pages')} className="flex items-center justify-between gap-3 pt-1">
    <button type="button" className={btn} disabled={page <= 1} onClick={(e) => go(page - 1, e.currentTarget)}>
      <CaretLeftIcon size={14} className="rtl:rotate-180" />{t('Previous')}
    </button>
    <span className="text-sm text-kumo-subtle">{isFa ? `صفحه ${num(page)} از ${num(pages)}` : `Page ${page} of ${pages}`}</span>
    <button type="button" className={btn} disabled={page >= pages} onClick={(e) => go(page + 1, e.currentTarget)}>
      {t('Next')}<CaretRightIcon size={14} className="rtl:rotate-180" />
    </button>
  </nav>;
}
