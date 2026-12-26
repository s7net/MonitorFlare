import { useCallback, useEffect, useState } from 'react';
import { Banner, Button, Empty, Loader, Switch } from '@cloudflare/kumo';
import { HardDrivesIcon } from '@phosphor-icons/react';
import { api, canEdit, errorMessage, poll } from '../api';
import { timeAgo } from '../components/common';
import { ms, num } from '../format';
import { isFa, t } from '../i18n';
import { PageHeader, useToast } from './ui';

interface Ballot { node: string; ok: boolean; ms: number; error: string }
interface Data {
  nodes: { id: string; name: string; state: 'new' | 'up' | 'down'; mode: 'push' | 'pull'; v: string | null; at: number | null; agent: boolean }[];
  services: { id: string; name: string; checkType: string; checkable: boolean; paused: boolean; agent: boolean; ballots: Ballot[] }[];
}

const editable = canEdit('services');
/** Agents came with 0.6. */
const able = (v: string | null) => Boolean(v) && !/^0\.[0-5]\./.test(v!);
const CARD = 'divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base';
/** The switch is on the right and the name on the left in both languages; what is between them gets a line of its own on a phone. */
const ROW = 'flex min-h-16 flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 py-3.5 ltr:flex-row-reverse sm:flex-nowrap sm:px-5';
const NAME = 'min-w-0 max-w-[70%] truncate text-base font-medium sm:max-w-[45%]';
const BETWEEN = 'order-last min-w-0 basis-full text-sm text-kumo-subtle sm:order-none sm:flex-1 sm:basis-0';

function Voices({ ballots }: { ballots: Ballot[] }) {
  if (!ballots.length) return <span className="text-sm text-kumo-subtle">{t('Waiting for the first results; checked from Cloudflare until then')}</span>;
  return (
    <ul className="flex flex-wrap gap-2 text-kumo-default">
      {ballots.map((b) => (
        <li key={b.node} title={b.error || undefined} className={`inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-sm ${b.ok ? 'border-kumo-line' : 'border-kumo-danger/25 bg-kumo-danger/[0.06]'}`}>
          <span role="img" aria-label={t(b.ok ? 'Operational' : 'Down')} className={`size-2 shrink-0 rounded-full ${b.ok ? 'bg-[#0a9c63]' : 'bg-[#e5000e]'}`} />
          <bdi className="max-w-40 truncate font-medium">{b.node}</bdi>
          <span className="text-kumo-subtle"><bdi>{b.ok ? ms(b.ms) : t('Down')}</bdi></span>
        </li>
      ))}
    </ul>
  );
}

export function AgentsSection() {
  const toast = useToast();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Data>('/api/admin/agents').then((d) => { setData(d); setError(''); }).catch((err) => setError(errorMessage(err))), []);
  useEffect(() => poll(load, 60_000), [load]);

  if (!data) return error ? <Banner variant="error" description={t(error)} /> : <div className="grid place-items-center py-24"><Loader /></div>;

  const save = async (next: Data) => {
    const before = data;
    setData(next);
    setBusy(true);
    try {
      await api('/api/admin/agents', { method: 'PUT', json: { nodes: next.nodes.filter((n) => n.agent).map((n) => n.id), services: next.services.filter((s) => s.agent).map((s) => s.id) } });
    } catch (err) {
      setData(before);
      toast.error(errorMessage(err));
    } finally { setBusy(false); }
  };
  const choose = (kind: 'nodes' | 'services', ids: string[], agent: boolean) =>
    void save({ ...data, [kind]: data[kind].map((x) => (ids.includes(x.id) ? { ...x, agent } : x)) });

  const services = data.services.filter((s) => s.checkable && !s.paused);
  const agents = data.nodes.filter((n) => n.agent);
  const all = services.length > 0 && services.every((s) => s.agent);
  const chosen = services.filter((s) => s.agent).length;

  return (
    <>
      <PageHeader title={t('Agents')} description={t('Your own servers check the services, and Cloudflare only collects the results. An outage is told when most of them agree.')} />
      {!data.nodes.length ? (
        <Empty icon={<HardDrivesIcon size={40} />} title={t('No servers yet')} description={t('Agents are servers from the Servers section. Add one there first.')}
          contents={<a href="#nodes" className="text-sm underline underline-offset-4">{t('Go to Servers')}</a>} />
      ) : (
        <div className="grid grid-cols-1 gap-10">
          <section className="grid min-w-0 grid-cols-1 gap-4">
            <div className="grid gap-1">
              <h2 className="text-lg font-semibold">{t('Which servers check')}</h2>
              <p className="text-sm text-kumo-subtle">{t(agents.length === 1 ? 'With one agent, Cloudflare gives the second vote when something fails. With three or more, the agents decide alone.'
                : 'When they do not agree and no side has the majority, Cloudflare checks too and decides.')}</p>
            </div>
            <ul className={CARD}>
              {data.nodes.map((n) => (
                <li key={n.id} className={ROW}>
                  <Switch aria-label={`${t('Agent')}: ${n.name}`} checked={n.agent} disabled={!editable || busy || (!n.agent && !able(n.v))} onCheckedChange={(v) => choose('nodes', [n.id], Boolean(v))} />
                  <span className={BETWEEN}>
                    {!n.v ? t('Not installed yet') : !able(n.v) ? <>{t('Needs a newer version. Run this on it:')} <code dir="ltr" className="whitespace-nowrap rounded bg-kumo-fill px-1.5 py-0.5 select-all">mf-node update</code></>
                      : n.state === 'down' ? t('Disconnected') : !n.agent ? t('Ready') : n.at ? <>{t('Last results')} {timeAgo(n.at * 1000)}</> : t(n.mode === 'pull' ? 'Starts with its next own report, within an hour' : 'Starts with its next report, within a few minutes')}
                  </span>
                  <bdi className={NAME}>{n.name}</bdi>
                </li>
              ))}
            </ul>
          </section>

          <section className="grid min-w-0 grid-cols-1 gap-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="grid min-w-0 gap-1">
                <h2 className="text-lg font-semibold">{t('What they check')}</h2>
                {services.length > 0 && <p className="text-sm text-kumo-subtle">{isFa ? `${num(chosen)} از ${num(services.length)} سرویس را عامل‌ها چک می‌کنند. بقیه از کلادفلر چک می‌شوند.` : `Agents check ${chosen} of ${services.length} services. The rest are checked from Cloudflare.`}</p>}
              </div>
              {editable && services.length > 0 && <Button variant="secondary" disabled={busy} onClick={() => choose('services', services.map((s) => s.id), !all)}>{t(all ? 'Remove all' : 'Choose all')}</Button>}
            </div>
            {!services.length ? <p className="rounded-xl border border-dashed border-kumo-line px-5 py-10 text-center text-sm text-kumo-subtle">{t('Agents can check websites, APIs and ports. There is no such service yet.')}</p> : (
              <ul className={CARD}>
                {services.map((s) => (
                  <li key={s.id} className={ROW}>
                    <Switch aria-label={`${t('Checked by agents')}: ${s.name}`} checked={s.agent} disabled={!editable || busy} onCheckedChange={(v) => choose('services', [s.id], Boolean(v))} />
                    {s.agent && agents.length > 0 && <div className={BETWEEN}><Voices ballots={s.ballots} /></div>}
                    <bdi className={NAME}>{s.name}</bdi>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm leading-7 text-kumo-subtle">{t('The address and headers of the chosen services are sent to the agents. Agents check public addresses only, never their own private network.')}</p>
          </section>
        </div>
      )}
    </>
  );
}
