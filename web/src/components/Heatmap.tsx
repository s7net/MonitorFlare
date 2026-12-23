import { useEffect, useState } from 'react';
import { Text } from '@cloudflare/kumo';
import { api } from '../api';
import { locale, num } from '../format';
import { t } from '../i18n';

interface Sample { time: number; down: number }
const hours = Array.from({ length: 24 }, (_, h) => h);
const levels = ['#129578', '#eec446', '#ed883d', '#dc444c', '#991b38'];
const labels = [t('No downtime'), 'Brief', 'Moderate', 'Long', 'Severe', t('No data')].map(t);
const level = (n?: number) => n === undefined ? 5 : n === 0 ? 0 : n <= 5 ? 1 : n <= 15 ? 2 : n <= 30 ? 3 : 4;
const key = (date: Date, hour: number) => date.toDateString() + '-' + hour;

export function Heatmap({ id }: { id: string }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await api<Sample[]>(`/api/services/${encodeURIComponent(id)}/hourly`);
        if (active) { setSamples(data); setFailed(false); }
      } catch { if (active) setFailed(true); }
    }
    load();
    const timer = setInterval(load, 15 * 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [id]);

  const counts = new Map<string, number>();
  for (const sample of samples) {
    const date = new Date(sample.time * 1000);
    const k = key(date, date.getHours());
    counts.set(k, (counts.get(k) || 0) + sample.down);
  }
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i, 12));
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-lg font-semibold">{t('Hourly downtime')}</h2>
        <Text variant="secondary" size="xs">{t('Last seven days')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</Text>
      </div>
      <div className="grid min-w-0 gap-4 rounded-xl border border-kumo-line p-4 sm:p-5">
          {failed && <p role="alert">{t('Refresh failed')}</p>}
          {/* Phones: days become columns and hours rows, so cells stay big enough to read. */}
          <div dir="ltr" className="grid grid-cols-[1.75rem_repeat(7,1fr)] gap-[3px] text-[11px] sm:hidden">
            <span />
            {days.map(day => <span key={day.toDateString()} className="pb-1 text-center text-kumo-subtle">{day.toLocaleDateString(locale, { weekday: 'narrow' })}</span>)}
            {hours.map(h => <div key={h} className="contents">
              <span className="-mt-0.5 text-end pe-1 leading-3 text-kumo-subtle">{h % 3 === 0 ? num(h) : ''}</span>
              {days.map(day => {
                const index = level(counts.get(key(day, h)));
                return <div key={day.toDateString()} className="h-3 rounded-[2px] bg-kumo-fill" style={{ backgroundColor: levels[index] }}
                  aria-label={day.toLocaleDateString(locale, { weekday: 'long' }) + ' ' + num(h) + ' · ' + labels[index]} />;
              })}
            </div>)}
          </div>
          <div className="min-w-0 max-sm:hidden">
            <table dir="ltr" className="mf-heat w-full table-fixed border-separate border-spacing-1 text-center text-xs">
              <thead><tr>{hours.map(h => <th key={h} className="font-normal text-kumo-subtle">{num(h)}</th>)}<th className="w-20" /></tr></thead>
              <tbody>{days.map(day => {
                const weekday = day.toLocaleDateString(locale, { weekday: 'long' });
                return <tr key={day.toDateString()}>
                  {hours.map(h => {
                    const index = level(counts.get(key(day, h)));
                    return <td key={h} aria-label={weekday + ' ' + num(h) + ' · ' + labels[index]}>
                      <div className="aspect-square rounded-[2px] sm:rounded-[3px] bg-kumo-fill" style={{ backgroundColor: levels[index] }} />
                    </td>;
                  })}
                  <th scope="row" className="text-end font-normal">
                    {weekday}
                  </th>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-kumo-subtle">
            {labels.map((label, i) => <span key={label} className="flex items-center gap-1.5">
              <span className="size-3 rounded-sm bg-kumo-fill" style={{ backgroundColor: levels[i] }} />{label}
            </span>)}
          </div>
      </div>
    </section>
  );
}
