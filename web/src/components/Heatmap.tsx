import { useEffect, useState } from 'react';
import { LayerCard, Text } from '@cloudflare/kumo';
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
        <Text variant="heading" as="h2">{t('Hourly downtime')}</Text>
        <Text variant="secondary" size="xs">{t('Last seven days')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</Text>
      </div>
      <LayerCard>
        <LayerCard.Primary className="grid min-w-0 gap-4 p-3 sm:p-5">
          {failed && <p role="alert">{t('Refresh failed')}</p>}
          <div className="min-w-0 overflow-x-auto">
            <table dir="ltr" className="mf-heat w-full table-fixed border-separate border-spacing-[2px] text-center text-xs sm:border-spacing-1">
              <thead><tr>{hours.map(h => <th key={h} className="font-normal text-kumo-subtle">{num(h)}</th>)}<th className="w-9 sm:w-20" /></tr></thead>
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
                    <span className="sm:hidden">{weekday.slice(0, 3)}</span>
                    <span className="hidden sm:inline">{weekday}</span>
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
        </LayerCard.Primary>
      </LayerCard>
    </section>
  );
}
