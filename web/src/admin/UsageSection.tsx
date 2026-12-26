import { useCallback, useEffect, useState } from 'react';
import { Banner, Button, Loader } from '@cloudflare/kumo';
import { ArrowClockwiseIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { locale, num } from '../format';
import { isFa, t } from '../i18n';
import type { SettingsProps } from './AdminApp';
import { PageHeader } from './ui';

interface Day { date: string; requests: number; mine: number; read: number; written: number }
interface Usage { days: Day[]; worker: string; size: number; problem?: 'token' | 'permission' | 'other'; detail?: string }

/** What Workers Free allows an account in a day, from midnight UTC. */
const FREE = { requests: 100_000, read: 5_000_000, written: 100_000 };
/** Workers Paid counts by month; a day's share of what the price includes. */
const PAID = { requests: 10_000_000 / 30, read: 25_000_000_000 / 30, written: 50_000_000 / 30 };
const FREE_DATABASE = 500e6, PAID_DATABASE = 10e9;
const CARD = 'rounded-xl border border-kumo-line bg-kumo-base';

const share = (used: number, limit: number) => (used / limit) * 100;
const pct = (n: number) => (n > 0 && n < 1 ? (isFa ? 'کمتر از ۱٪' : 'under 1%') : isFa ? `${num(Math.round(n))}٪` : `${Math.round(n)}%`);
const tone = (n: number) => (n >= 90 ? 'bg-[#e5000e]' : n >= 70 ? 'bg-[#e08a00]' : 'bg-[#0a9c63]');
const megabytes = (n: number) => `${(n / 1e6).toLocaleString('en-US', { maximumFractionDigits: n < 10e6 ? 1 : 0 })} MB`;
const weekday = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString(locale, { weekday: 'long', timeZone: 'UTC' });

function Meter({ title, used, limit, text, note }: { title: string; used: number; limit: number; text: string; note?: string }) {
  const n = share(used, limit);
  return (
    <div className={`grid content-start gap-3 p-5 ${CARD}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-base font-medium">{title}</h3>
        <span className="text-2xl font-semibold"><bdi>{pct(n)}</bdi></span>
      </div>
      <div role="meter" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(n))} className="h-2.5 overflow-hidden rounded-full bg-kumo-fill">
        <div className={`h-full rounded-full ${tone(n)}`} style={{ width: `${Math.min(100, used ? Math.max(1, n) : 0)}%` }} />
      </div>
      <p className="text-sm text-kumo-subtle">{text}</p>
      {note && <p className="text-sm text-kumo-subtle">{note}</p>}
    </div>
  );
}

export function UsageSection({ settings }: SettingsProps) {
  const [data, setData] = useState<Usage>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { setData(await api<Usage>('/api/admin/usage')); setError(''); } catch (err) { setError(errorMessage(err)); }
    setBusy(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!data) return error ? <Banner variant="error" description={t(error)} /> : <div className="grid place-items-center py-24"><Loader /></div>;

  const paid = settings.workersPlan === 'paid';
  const limits = paid ? PAID : FREE;
  const today = data.days.at(-1);
  const of = (used: number, limit: number) => (isFa ? `${num(used)} از ${num(Math.round(limit))}` : `${num(used)} of ${num(Math.round(limit))}`);
  const midnight = new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const highest = Math.max(1, ...data.days.map((d) => d.requests));

  return (
    <>
      <PageHeader title={t('Usage')} description={paid ? t('Your plan counts by month. Each day is compared with one thirtieth of what it includes.')
        : isFa ? `سهمیه‌ی رایگان کلادفلر برای کل حساب است و هر روز ساعت ${midnight} به وقت شما از نو شروع می‌شود.` : `Cloudflare’s free quota is for the whole account and starts again every day at ${midnight} your time.`}
        action={<Button variant="secondary" loading={busy} icon={<ArrowClockwiseIcon size={18} />} onClick={() => void load()}>{t('Refresh')}</Button>} />
      <div className="grid grid-cols-1 gap-8">
        {error && <Banner variant="error" description={t(error)} />}
        {data.problem && (
          <section className={`grid gap-3 p-5 text-sm leading-7 sm:p-6 ${CARD}`}>
            <h2 className="text-base font-semibold">{t(data.problem === 'token' ? 'A Cloudflare token is needed to read the usage' : data.problem === 'permission' ? 'The saved token may not read the usage' : 'Cloudflare did not give the usage')}</h2>
            {data.problem === 'other' ? <p>{t('Try again in a few minutes. If it stays, check the account ID in Updates.')}</p> : (
              <p>{t('In Cloudflare, open My Profile, then API Tokens, and give the token this permission besides the ones it has:')} <code dir="ltr" className="inline-block rounded bg-kumo-fill px-2 leading-7">Account · Account Analytics · Read</code></p>
            )}
            {data.detail && <p className="ltr-field break-words text-kumo-subtle"><bdi>{data.detail}</bdi></p>}
            <p className="flex flex-wrap gap-x-6 gap-y-1">
              <a className="underline underline-offset-4" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer">{t('Open the tokens in Cloudflare')}</a>
              <a className="underline underline-offset-4" href="#updates">{t('Go to Updates')}</a>
            </p>
          </section>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {today && <>
            <Meter title={t('Requests today')} used={today.requests} limit={limits.requests} text={of(today.requests, limits.requests)}
              note={!data.worker ? undefined : isFa ? `${num(today.mine)} تا از آن برای MonitorFlare است.` : `${num(today.mine)} of them are MonitorFlare’s.`} />
            <Meter title={t('Database rows written today')} used={today.written} limit={limits.written} text={of(today.written, limits.written)} />
            <Meter title={t('Database rows read today')} used={today.read} limit={limits.read} text={of(today.read, limits.read)} />
          </>}
          {data.size > 0 && <Meter title={t('Database size')} used={data.size} limit={paid ? PAID_DATABASE : FREE_DATABASE}
            text={isFa ? `\u2066${megabytes(data.size)}\u2069 از \u2066${megabytes(paid ? PAID_DATABASE : FREE_DATABASE)}\u2069` : `${megabytes(data.size)} of ${megabytes(paid ? PAID_DATABASE : FREE_DATABASE)}`} />}
        </div>

        {data.days.length > 0 && (
          <section className={`grid gap-5 p-5 sm:p-6 ${CARD}`}>
            <h2 className="text-base font-semibold">{t('Requests in the last 7 days')}</h2>
            <ul className="grid gap-4">
              {[...data.days].reverse().map((d, i) => (
                <li key={d.date} className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm">
                  <span className="truncate">{i ? weekday(d.date) : t('Today')}</span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-kumo-fill"><span className={`block h-full rounded-full ${tone(share(d.requests, limits.requests))}`} style={{ width: `${(d.requests / highest) * 100}%` }} /></span>
                  <span className="text-end"><bdi>{num(d.requests)}</bdi></span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-sm leading-7 text-kumo-subtle">{t('The numbers come from Cloudflare and are a few minutes behind. They include every Worker and database in the account.')}</p>
      </div>
    </>
  );
}
