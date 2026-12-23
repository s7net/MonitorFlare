import { useState } from 'react';
import { Badge, Button, Tooltip } from '@cloudflare/kumo';
import { CaretLeftIcon, CaretRightIcon, DesktopIcon, MoonIcon, SunIcon, TranslateIcon } from '@phosphor-icons/react';
import type { HealthCheck, Service } from '../types';
import { useTheme, type ThemeMode } from '../theme';
import { locale, ms, num, phrases } from '../format';
import { isFa, setLang, t } from '../i18n';

const NEXT: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const ICON = { system: DesktopIcon, light: SunIcon, dark: MoonIcon };

/** Switches between Persian and English; the label names the other language in that language. */
/** Brand from the last visit, so a refresh doesn't flash the default name and logo before settings load. */
export interface Brand { brandName: string; brandNameFa?: string; brandLogoUrl?: string; brandColor?: string }
export function cachedBrand(): Brand | null {
  try { return JSON.parse(localStorage.getItem('mf-brand') || 'null'); } catch { return null; }
}
export function rememberBrand(s: Brand) {
  localStorage.setItem('mf-brand', JSON.stringify({ brandName: s.brandName, brandNameFa: s.brandNameFa, brandLogoUrl: s.brandLogoUrl, brandColor: s.brandColor }));
}

export function LangToggle({ className }: { className?: string }) {
  const label = isFa ? 'English' : 'فارسی';
  const onClick = () => setLang(isFa ? 'en' : 'fa');
  if (className) return <button type="button" className={className} onClick={onClick} title={label} aria-label={label}><TranslateIcon size={16} /></button>;
  return <Button variant="ghost" shape="square" icon={<TranslateIcon size={16} />} aria-label={label} title={label} onClick={onClick} />;
}

export function ThemeToggle({ filled = false, className }: { filled?: boolean; className?: string }) {
  const [mode, setMode] = useTheme();
  const Icon = ICON[mode];
  if (className) return (
    <button type="button" className={className} title={`Theme: ${mode}`} aria-label={`Theme: ${mode}. Switch to ${NEXT[mode]}`} onClick={() => setMode(NEXT[mode])}>
      <Icon size={16} />
    </button>
  );
  return (
    <Tooltip
      content={`Theme: ${mode}`}
      render={
        <Button
          variant="ghost"
          shape="square"
          icon={filled ? <Icon size={20} weight="fill" className="size-5 text-kumo-default" /> : <Icon size={16} />}
          aria-label={`Theme: ${mode}. Switch to ${NEXT[mode]}`}
          onClick={() => setMode(NEXT[mode])}
        />
      }
    />
  );
}

export function StatusBadge({ status }: { status?: Service['lastStatus'] }) {
  if (!status) return <Badge variant="neutral" appearance="dot">{t('Pending')}</Badge>;
  if (status === 'maintenance') return <Badge variant="info" appearance="dot">{t('Maintenance')}</Badge>;
  return status === 'healthy' ? (
    <Badge variant="success" appearance="dot">{t('Operational')}</Badge>
  ) : (
    <Badge variant="error" appearance="dot">{t('Down')}</Badge>
  );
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

/** One bar per check (or quarter-hour), oldest on the left; empty slots pad to `slots` so rows line up. */
export function UptimeBars({ checks, slots = 90 }: { checks: HealthCheck[]; slots?: number }) {
  const [selected, select] = useState<string>();
  const current = checks.find(c => c.id === selected);
  const recent = checks.slice(0, slots).reverse();
  const padding = Math.max(0, slots - recent.length);
  return (
    <>
    <div dir="ltr" className="flex h-8 items-stretch gap-px">
      {Array.from({ length: padding }, (_, i) => (
        <span key={`p${i}`} className="flex-1 rounded-sm bg-kumo-fill" />
      ))}
      {recent.map((c) => (
        <button type="button" onClick={() => select(selected === c.id ? undefined : c.id)}
          key={c.id}
          title={`${formatTime(c.timestamp)} · ${c.status} · ${ms(c.responseTime)}${c.error ? ` · ${c.error}` : ''}`}
          className={`flex-1 rounded-sm ${c.status === 'healthy' ? 'bg-[#129578]' : 'bg-kumo-danger'}`}
        />
      ))}
    </div>
    {current && <p role="status" className="mt-2 text-xs">{formatTime(current.timestamp)} · {current.status} · {ms(current.responseTime)} {current.error}</p>}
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
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-40 w-full" aria-label={t('Response time chart')}>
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
