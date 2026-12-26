import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Banner, Button, Empty, Loader, Switch } from '@cloudflare/kumo';
import { CaretDownIcon, CopyIcon, HardDrivesIcon } from '@phosphor-icons/react';
import { api, canEdit, errorMessage, poll } from '../api';
import { timeAgo } from '../components/common';
import { ms, num } from '../format';
import { isFa, t } from '../i18n';
import type { SettingsProps } from './AdminApp';
import { TINT } from './NodesSection';
import { PageHeader, useToast } from './ui';

interface Ballot { id: string; node: string; ok: boolean; ms: number; error: string }
interface Service { id: string; name: string; checkType: string; checkable: boolean; paused: boolean; agent: boolean; ballots: Ballot[] }
interface Data {
  nodes: { id: string; name: string; state: 'new' | 'up' | 'down'; mode: 'push' | 'pull'; v: string | null; at: number | null; agent: boolean }[];
  services: Service[];
}

const editable = canEdit('services');
/** Agents came with 0.6. */
const able = (v: string | null) => Boolean(v) && !/^0\.[0-5]\./.test(v!);
const CARD = 'rounded-xl border border-kumo-line bg-kumo-base';
/** Names on the left and switches on the right, in both languages. */
const SIDES = 'flex items-center justify-between gap-4 ltr:flex-row-reverse';
const GOOD = 'bg-[#129578]', BAD = 'bg-kumo-danger', UNSURE = 'bg-kumo-warning';
const UPDATE = 'mf-node update';

/** The same rule as verdict() in src/modules/nodes/agents.ts. */
function outcome(ballots: Ballot[]): { label: string; dot: string } {
  const bad = ballots.filter((b) => !b.ok).length;
  if (!ballots.length) return { label: 'Waiting', dot: 'bg-kumo-line' };
  if (!bad) return { label: 'Operational', dot: GOOD };
  if (ballots.length === 1 || bad * 2 === ballots.length) return { label: 'Cloudflare decides', dot: UNSURE };
  return bad * 2 > ballots.length ? { label: 'Down', dot: BAD } : { label: 'Operational', dot: GOOD };
}
const average = (ballots: Ballot[]) => { const good = ballots.filter((b) => b.ok); return good.length ? Math.round(good.reduce((n, b) => n + b.ms, 0) / good.length) : undefined; };

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-row-reverse items-center justify-between gap-4 px-5 py-3 sm:grid sm:content-start sm:justify-normal sm:gap-1 sm:py-5">
      <dd className="text-xl font-semibold sm:text-3xl"><bdi>{value}</bdi></dd>
      <dt className="text-sm text-kumo-subtle">{label}</dt>
    </div>
  );
}

function ServiceRow({ service, watched, children }: { service: Service; watched: boolean; children: ReactNode }) {
  const { ballots } = service;
  const { label, dot } = outcome(ballots);
  const split = ballots.some((b) => !b.ok);
  // A disagreement is what someone comes here to read, so it starts open.
  const [chosen, setChosen] = useState<boolean>();
  const open = watched && ballots.length > 0 && (chosen ?? split);
  const slowest = Math.max(1, ...ballots.map((b) => (b.ok ? b.ms : 0)));
  const fine = ballots.filter((b) => b.ok).length;
  const mean = label === 'Down' ? undefined : average(ballots);
  return (
    <li>
      <div className={`${SIDES} min-h-16 flex-wrap px-4 py-3 sm:flex-nowrap sm:px-5`}>
        {children}
        {watched && (
          <button type="button" disabled={!ballots.length} aria-expanded={open} onClick={() => setChosen(!open)}
            className="order-last flex min-h-9 min-w-0 basis-full items-center gap-3 rounded-lg text-start text-sm enabled:cursor-pointer sm:order-none sm:flex-1 sm:basis-0">
            <span className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 font-semibold whitespace-nowrap ${TINT[dot] ?? 'border-kumo-line'}`}><span aria-hidden className={`size-2 rounded-full ${dot}`} />{t(label)}</span>
            {ballots.length ? <>
              <span aria-hidden className="flex w-20 shrink-0 gap-1 sm:w-28">{ballots.map((b) => <span key={b.id} className={`h-2 flex-1 rounded-full ${b.ok ? GOOD : BAD}`} />)}</span>
              <span className="text-kumo-subtle max-sm:sr-only">{isFa ? `${num(fine)} از ${num(ballots.length)} عامل به آن رسیدند` : `${fine} of ${ballots.length} agents reached it`}</span>
              {mean !== undefined && <span className="ms-auto shrink-0 text-kumo-subtle"><bdi>{ms(mean)}</bdi></span>}
              <CaretDownIcon size={16} className={`shrink-0 text-kumo-subtle transition-transform ${mean === undefined ? 'ms-auto' : ''} ${open ? 'rotate-180' : ''}`} />
            </> : <span className="text-kumo-subtle">{t('Checked from Cloudflare until the first results')}</span>}
          </button>
        )}
        <bdi className="min-w-0 max-w-[70%] truncate text-left text-base font-medium sm:w-52 sm:max-w-[30%]">{service.name}</bdi>
      </div>
      {open && (
        <ul dir="ltr" className="grid gap-3 border-t border-kumo-line bg-kumo-fill/30 px-4 py-4 sm:px-5">
          {ballots.map((b) => (
            <li key={b.id} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-4 text-sm">
              <bdi className="truncate font-medium">{b.node}</bdi>
              {b.ok ? <span aria-hidden className="h-2 overflow-hidden rounded-full bg-kumo-fill"><span className={`block h-full rounded-full ${GOOD}`} style={{ width: `${Math.max(3, (b.ms / slowest) * 100)}%` }} /></span>
                : <span className="break-words text-kumo-subtle"><bdi>{b.error}</bdi></span>}
              {b.ok ? <bdi className="text-kumo-subtle">{ms(b.ms)}</bdi> : <span className="font-semibold text-kumo-danger">{t('Down')}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function AgentsSection({ settings }: SettingsProps) {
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
  const chosen = services.filter((s) => s.agent);
  const all = services.length > 0 && chosen.length === services.length;
  const voted = agents.length ? chosen.filter((s) => s.ballots.length) : [];
  const old = data.nodes.filter((n) => !n.agent && n.v && !able(n.v)), missing = data.nodes.filter((n) => !n.agent && !n.v);
  const tiles = data.nodes.filter((n) => n.agent || able(n.v));
  const copy = () => navigator.clipboard.writeText(UPDATE).then(() => toast.success('Copied'), () => toast.error('Could not copy'));

  return (
    <>
      <PageHeader title={t('Agents')} description={t('Your own servers check the services, and Cloudflare only collects the results. An outage is told when most of them agree.')} />
      {!data.nodes.length ? (
        <Empty icon={<HardDrivesIcon size={40} />} title={t('No servers yet')} description={t('Agents are servers from the Servers section. Add one there first.')}
          contents={<a href="#nodes" className="text-sm underline underline-offset-4">{t('Go to Servers')}</a>} />
      ) : (
        <div className="grid grid-cols-1 gap-10">
          <dl className={`grid grid-cols-1 divide-y divide-kumo-line sm:grid-cols-3 sm:divide-x sm:divide-y-0 ${CARD}`}>
            <Figure value={num(agents.length)} label={t('active agents')} />
            <Figure value={isFa ? `${num(voted.length)} از ${num(services.length)}` : `${voted.length} of ${services.length}`} label={t('services with a vote')} />
            <Figure value={num(Math.round((voted.length * 1440) / (settings.checkInterval || 1)))} label={t('checks a day taken off Cloudflare')} />
          </dl>

          <section className="grid min-w-0 grid-cols-1 gap-4">
            <div className="grid gap-1">
              <h2 className="text-lg font-semibold">{t('Which servers check')}</h2>
              <p className="text-sm text-kumo-subtle">{t(agents.length < 3 ? 'With three or more, the agents decide alone. With fewer, Cloudflare checks too when something fails.'
                : 'When they do not agree and no side has the majority, Cloudflare checks too and decides.')}</p>
            </div>
            {tiles.length > 0 && (
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {tiles.map((n) => {
                  const own = chosen.flatMap((s) => s.ballots.filter((b) => b.id === n.id));
                  const bad = own.filter((b) => !b.ok).length, mean = average(own);
                  const [dot, label] = n.state === 'down' ? [BAD, t('Disconnected')] : !n.agent ? ['bg-kumo-line', t('Ready')]
                    : own.length ? [GOOD, `${t('Last results')} ${timeAgo(n.at! * 1000)}`] : [UNSURE, t(n.mode === 'pull' ? 'Starts within an hour' : 'Starts within a few minutes')];
                  return (
                    <li key={n.id} className={`grid content-start gap-4 p-5 transition-colors ${CARD} ${n.agent ? '' : 'border-dashed'}`}>
                      <div className={SIDES}>
                        <Switch aria-label={`${t('Agent')}: ${n.name}`} checked={n.agent} disabled={!editable || busy || (!n.agent && !able(n.v))} onCheckedChange={(v) => choose('nodes', [n.id], Boolean(v))} />
                        <bdi className="min-w-0 truncate text-lg font-semibold">{n.name}</bdi>
                      </div>
                      <p className="flex items-center gap-2 text-sm text-kumo-subtle"><span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />{label}</p>
                      {n.agent && own.length > 0 && (
                        <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-kumo-line pt-4 text-sm">
                          <span>{isFa ? `${num(own.length)} سرویس` : `${own.length} services`}</span>
                          {bad > 0 && <span className="font-semibold text-kumo-danger">{isFa ? `${num(bad)} قطع` : `${bad} down`}</span>}
                          {mean !== undefined && <span className="ms-auto text-kumo-subtle"><bdi>{ms(mean)}</bdi></span>}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {(old.length > 0 || missing.length > 0) && (
              <div className="grid gap-3 rounded-xl border border-dashed border-kumo-line px-5 py-4 text-sm">
                {old.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="min-w-0 leading-7">{t('These need a newer version. Update the panel first, then run this on each:')} <bdi className="font-medium">{old.map((n) => n.name).join(isFa ? '، ' : ', ')}</bdi></p>
                    <button type="button" dir="ltr" onClick={copy} aria-label={`${t('Copy')}: ${UPDATE}`} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-kumo-fill px-3 font-mono"><CopyIcon size={16} className="text-kumo-subtle" />{UPDATE}</button>
                  </div>
                )}
                {missing.length > 0 && <p className="leading-7 text-kumo-subtle">{t('Not installed yet')}: <bdi>{missing.map((n) => n.name).join(isFa ? '، ' : ', ')}</bdi></p>}
              </div>
            )}
          </section>

          <section className="grid min-w-0 grid-cols-1 gap-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="grid min-w-0 gap-1">
                <h2 className="text-lg font-semibold">{t('What they check')}</h2>
                <p className="text-sm text-kumo-subtle">{t('Select a service to see the vote of each agent. What is off is checked from Cloudflare.')}</p>
              </div>
              {editable && services.length > 0 && <Button variant="secondary" disabled={busy} onClick={() => choose('services', services.map((s) => s.id), !all)}>{t(all ? 'Remove all' : 'Choose all')}</Button>}
            </div>
            {!services.length ? <p className="rounded-xl border border-dashed border-kumo-line px-5 py-10 text-center text-sm text-kumo-subtle">{t('Agents can check websites, APIs and ports. There is no such service yet.')}</p> : (
              <ul className={`divide-y divide-kumo-line overflow-hidden ${CARD}`}>
                {services.map((s) => (
                  <ServiceRow key={s.id} service={s} watched={s.agent && agents.length > 0}>
                    <Switch aria-label={`${t('Checked by agents')}: ${s.name}`} checked={s.agent} disabled={!editable || busy} onCheckedChange={(v) => choose('services', [s.id], Boolean(v))} />
                  </ServiceRow>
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
