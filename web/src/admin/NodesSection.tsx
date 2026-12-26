import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Empty, Input, Loader } from '@cloudflare/kumo';
import { CopyIcon, HardDrivesIcon, PlusIcon } from '@phosphor-icons/react';
import { COL, type Metric, type NodeInfo, type Point } from '../../../src/shared/node-metrics';
import { api, canEdit, errorMessage, poll } from '../api';
import { timeAgo } from '../components/common';
import { isFa, t } from '../i18n';
import { NodeDashboard, pct } from './NodeDashboard';
import { FormFooter, FormHeader, FormRow, PageHeader, useToast } from './ui';

export interface Node {
  id: string; name: string; mode: 'push' | 'pull'; every: 1 | 5; port: number; address: string; ip: string; limits: [number, number, number];
  state: 'new' | 'up' | 'down'; closed: boolean; seenAt: number; hot: Metric[]; last: Point | null;
  info: Partial<NodeInfo>;
}

const editable = canEdit('services');
export function status(n: Node): { label: string; dot: string } {
  if (!n.seenAt) return { label: 'Waiting for the server', dot: 'bg-kumo-line' };
  if (n.state === 'down') return { label: 'Disconnected', dot: 'bg-kumo-danger' };
  if (n.hot.length) return { label: 'Over the limit', dot: 'bg-kumo-warning' };
  if (n.closed) return { label: 'Port closed', dot: 'bg-kumo-warning' };
  return { label: 'Connected', dot: 'bg-[#129578]' };
}

/** The tint around a state, by the color of its dot. */
export const TINT: Record<string, string> = { 'bg-[#129578]': 'border-[#129578]/25 bg-[#129578]/[0.06]', 'bg-kumo-danger': 'border-kumo-danger/25 bg-kumo-danger/[0.06]', 'bg-kumo-warning': 'border-kumo-warning/25 bg-kumo-warning/[0.06]' };

function Status({ node }: { node: Node }) {
  const { label, dot } = status(node);
  return <span className={`inline-flex h-9 w-fit items-center gap-2 rounded-lg border px-3 text-[15px] font-semibold whitespace-nowrap ${TINT[dot] ?? 'border-kumo-line'}`}><span aria-hidden className={`size-2.5 rounded-full ${dot}`} />{t(label)}</span>;
}

function Meter({ label, value, hot }: { label: string; value: number | undefined; hot: boolean }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-kumo-subtle">{label}</span>
        <span className="font-medium">{value === undefined ? '–' : pct(value)}</span>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-kumo-fill">
        <div className={`h-full rounded-full ${hot ? 'bg-kumo-danger' : 'bg-kumo-contrast'}`} style={{ width: `${value ?? 0}%` }} />
      </div>
    </div>
  );
}

const METERS: [Metric, string][] = [['cpu', 'CPU'], ['mem', 'Memory'], ['disk', 'Disk']];
const Meters = ({ node }: { node: Node }) => <>{METERS.map(([key, label]) => <Meter key={key} label={t(label)} value={node.last?.[COL[key]]} hot={node.hot.includes(key)} />)}</>;

function Choice<T extends string | number>({ name, value, options, onChange }: { name: string; value: T; options: [T, string, string][]; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid gap-2 sm:grid-cols-2">
      {options.map(([key, label, hint]) => (
        <label key={key} className="group grid cursor-pointer content-start gap-1 rounded-lg border border-kumo-line px-3 py-2.5 transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
          <input type="radio" name={name} className="sr-only" checked={value === key} onChange={() => onChange(key)} />
          <span className="text-sm font-medium">{label}</span>
          <span className="text-[13px] text-kumo-subtle group-has-checked:text-inherit group-has-checked:opacity-75">{hint}</span>
        </label>
      ))}
    </div>
  );
}

function NodeForm({ node, onClose, onSaved }: { node: Node | null; onClose: () => void; onSaved: (created?: { id: string; token: string }) => void }) {
  const top = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(node?.name ?? '');
  const [mode, setMode] = useState(node?.mode ?? 'push');
  const [every, setEvery] = useState<1 | 5>(node?.every ?? 5);
  const [port, setPort] = useState(String(node?.port ?? 9797));
  const [address, setAddress] = useState(node?.address ?? '');
  const [limits, setLimits] = useState((node?.limits ?? [90, 90, 90]).map(String));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const json = { name, mode, every, port: Number(port), address, limits: limits.map(Number) };
    try {
      if (node) { await api(`/api/admin/nodes/${node.id}`, { method: 'PUT', json }); onSaved(); }
      else onSaved(await api('/api/admin/nodes', { method: 'POST', json }));
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to servers')} title={node ? t('Edit server') : t('Add server')} disabled={saving} onClose={onClose}
        subtitle={node ? undefined : t('After this you get one command. Run it on the server and the rest is done for you.')} />
      <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        <FormRow title={t('Name')} hint={t('Shown in the panel and in alerts.')}>
          <Input aria-label={t('Name')} required autoFocus={!node} dir="auto" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={isFa ? 'مثلاً سرور اصلی' : 'Main server'} />
        </FormRow>
        <FormRow title={t('Connection')} hint={t('Who starts the connection.')}>
          <Choice name={t('Connection')} value={mode} onChange={setMode} options={[
            ['push', t('The server sends'), t('No open port is needed. Works behind a firewall too. The best choice for most servers.')],
            ['pull', t('MonitorFlare asks'), t('For a server that cannot reach your panel regularly. Needs one open port.')],
          ]} />
          {mode === 'pull' && (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Input required type="number" min={1024} max={65535} dir="ltr" label={t('Port')} value={port} onChange={(e) => setPort(e.target.value)} description={t('The installer opens it in ufw and firewalld. Open it in your provider’s firewall yourself.')} />
              <Input dir="ltr" maxLength={255} label={t('Server address')} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={node?.ip || '203.0.113.10'} description={t('Leave it empty to use the address the server connects from.')} />
            </div>
          )}
        </FormRow>
        <FormRow title={t('Interval')} hint={t('Readings are taken every 10 seconds either way and none is lost.')}>
          <Choice name={t('Interval')} value={every} onChange={setEvery} options={[
            [5, t('Every 5 minutes'), t(mode === 'pull' ? 'An outage is noticed after about 15 minutes.' : 'An outage is noticed after about 11 minutes. Lightest on Cloudflare’s free plan.')],
            [1, t('Every minute'), t(mode === 'pull' ? 'An outage is noticed after about 3 minutes.' : 'An outage is noticed after about 3 minutes. Uses 1,440 of the 100,000 free requests a day.')],
          ]} />
        </FormRow>
        <FormRow title={t('Alert limits')} hint={t('Percent. You are told after three minutes over the limit. 0 turns it off.')}>
          <div className="grid grid-cols-3 gap-4">
            {METERS.map(([key, label], i) => (
              <Input key={key} required type="number" min={0} max={100} dir="ltr" label={t(label)} value={limits[i]} onChange={(e) => setLimits(limits.map((l, j) => (j === i ? e.target.value : l)))} />
            ))}
          </div>
        </FormRow>
      </div>
      <FormFooter error={error} saving={saving} disabled={!name.trim()} onClose={onClose} label={node ? t('Save changes') : t('Create command')} />
    </form>
  );
}

/** The one command, and the server appearing by itself once it was run. */
function Install({ token, node, onClose, onOpen }: { token: string; node?: Node; onClose: () => void; onOpen: () => void }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [since] = useState(() => node?.seenAt ?? 0);
  const command = `curl -fsSL ${location.origin}/node.sh | sh -s -- ${token}`;
  const connected = Boolean(node && node.seenAt > since);
  const copy = () => navigator.clipboard.writeText(command).then(() => setCopied(true), () => toast.error('Could not copy. Select the command and copy it yourself.'));
  return (
    <div className="grid gap-6">
      <FormHeader back={t('Back to servers')} title={t('Run this on the server')} subtitle={node?.name} disabled={false} onClose={onClose} />
      <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
        <div className="grid gap-4 px-5 py-6 sm:px-6">
          <p className="text-sm text-kumo-subtle">{t('Paste it in the server’s terminal. It downloads the program, starts it and keeps it running after a restart. For Linux with systemd.')}</p>
          <pre dir="ltr" tabIndex={0} className="overflow-x-auto rounded-lg border border-white/10 bg-[#0a0a0a] p-4 font-mono text-[13px] leading-6 whitespace-pre-wrap break-all text-white select-all">{command}</pre>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-kumo-subtle">{t('Shown only once. Later you can make a new command.')}</p>
            <Button variant="primary" icon={<CopyIcon />} onClick={copy}>{copied ? t('Copied') : t('Copy command')}</Button>
          </div>
        </div>
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm sm:px-6">
          {connected ? <><span className="grid gap-1"><span className="inline-flex items-center gap-2 font-medium"><span aria-hidden className="size-2 rounded-full bg-[#129578]" />{t('The server is connected.')}</span><span className="text-[13px] text-kumo-subtle">{t('The first numbers arrive within about two minutes and show here by themselves. The charts fill up little by little after that.')}</span></span><Button onClick={onOpen}>{t('Open server')}</Button></>
            : <span className="inline-flex items-center gap-3 text-kumo-subtle"><Loader size="sm" />{t('Waiting for the server…')}</span>}
        </div>
      </div>
    </div>
  );
}

/** The open server is in the address, so it can be bookmarked and Back works. */
const viewFromHash = (): View => { const id = /^#nodes\/([\w-]+)$/.exec(location.hash)?.[1]; return id ? { kind: 'details', id } : { kind: 'list' }; };

type View = { kind: 'list' } | { kind: 'form'; node: Node | null } | { kind: 'install'; id: string; token: string } | { kind: 'details'; id: string };

export function NodesSection() {
  const toast = useToast();
  const [view, setView] = useState<View>(viewFromHash);
  const [data, setData] = useState<{ version: string; nodes: Node[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api('/api/admin/nodes')); setError(''); } catch (err) { setError(errorMessage(err)); }
  }, []);
  // Often while someone waits for a new server, once a minute otherwise.
  const waiting = view.kind === 'install';
  useEffect(() => poll(load, waiting ? 5_000 : 60_000), [load, waiting]);
  useEffect(() => {
    const follow = () => { if (/^#nodes(\/|$)/.test(location.hash)) setView(viewFromHash()); };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  const list = () => { setView({ kind: 'list' }); location.hash = 'nodes'; void load(); };
  const open = (id: string) => { setView({ kind: 'details', id }); location.hash = 'nodes/' + id; };

  if (view.kind === 'form') {
    return <NodeForm node={view.node} onClose={() => (view.node ? open(view.node.id) : list())}
      onSaved={(created) => {
        if (created) return setView({ kind: 'install', ...created });
        toast.success('Server saved');
        open(view.node!.id);
      }} />;
  }
  if (view.kind === 'install') {
    const node = data?.nodes.find((n) => n.id === view.id);
    // Remounts once the server is in the list, so an earlier report does not count as the new connection.
    return <Install key={node ? 'known' : 'new'} token={view.token} node={node} onClose={list} onOpen={() => open(view.id)} />;
  }
  if (view.kind === 'details') {
    return <NodeDashboard id={view.id} onClose={list} onEdit={(node) => setView({ kind: 'form', node })}
      onToken={async (node) => {
        try {
          const { token } = await api<{ token: string }>(`/api/admin/nodes/${node.id}/token`, { method: 'POST' });
          setView({ kind: 'install', id: node.id, token });
        } catch (err) { toast.error(errorMessage(err)); }
      }}
      onRemove={async (node) => {
        try { await api(`/api/admin/nodes/${node.id}`, { method: 'DELETE' }); toast.success('Server removed'); list(); } catch (err) { toast.error(errorMessage(err)); }
      }} />;
  }

  const add = editable && <Button variant="primary" icon={<PlusIcon />} onClick={() => setView({ kind: 'form', node: null })}>{t('Add server')}</Button>;
  return (
    <>
      <PageHeader title={t('Servers')} description={t('CPU, memory, disk and network of your servers, from a small program that runs on them.')} action={data?.nodes.length ? add : undefined} />
      {!data ? (error ? <p role="alert" className="text-sm text-kumo-danger">{t(error)}</p> : <div className="grid place-items-center py-24"><Loader /></div>)
        : !data.nodes.length ? <Empty icon={<HardDrivesIcon size={40} />} title={t('No servers yet')} description={t('Add one, run one command on it, and its numbers show here.')} contents={add || undefined} />
        : (
          <ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            {data.nodes.map((n) => (
              <li key={n.id}>
                <button type="button" dir="ltr" onClick={() => open(n.id)}
                  className="grid w-full cursor-pointer items-center gap-x-8 gap-y-4 px-5 py-4 text-start transition-colors hover:bg-kumo-fill/40 focus-visible:outline-2 focus-visible:-outline-offset-2 lg:grid-cols-[minmax(0,1fr)_11rem_minmax(0,1.4fr)]">
                  <span className="grid min-w-0 gap-1">
                    <span dir="auto" className="truncate text-lg font-medium lg:text-left">{n.name}</span>
                    <span dir="auto" className="truncate text-sm text-kumo-subtle lg:text-left">{n.info.os ? <bdi>{n.info.os}</bdi> : t('Not installed yet')}
                      {n.info.v && n.info.v !== data.version && <> · {t('Update available')}</>}</span>
                  </span>
                  <span dir={isFa ? 'rtl' : 'ltr'} className="grid gap-1.5 max-lg:justify-self-end"><Status node={n} />{n.seenAt > 0 && <span className="text-[13px] text-kumo-subtle">{n.last ? timeAgo(n.seenAt * 1000) : t('Collecting the first data')}</span>}</span>
                  <span dir={isFa ? 'rtl' : 'ltr'} className="grid grid-cols-3 gap-5"><Meters node={n} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {data?.nodes.some((n) => n.info.v && n.info.v !== data.version) && (
        <p className="mt-4 text-sm text-kumo-subtle">{t('To update a server, run this on it:')} <code dir="ltr" className="rounded bg-kumo-fill px-1.5 py-0.5 select-all">curl -fsSL {location.origin}/node.sh | sh</code></p>
      )}
    </>
  );
}
