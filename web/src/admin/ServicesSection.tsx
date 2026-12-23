import { Fragment, useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Banner,
  Button,
  Checkbox,
  ClipboardText,
  Empty,
  Input,
  LayerCard,
  LayerDialog,
  Loader,
  Select,
  Table,
  Text,
} from '@cloudflare/kumo';
import { CopyIcon, CrosshairIcon, DotsSixVerticalIcon, EyeIcon, HeartbeatIcon, IdentificationBadgeIcon, SlidersHorizontalIcon, DownloadSimpleIcon, FlaskIcon, PauseIcon, PencilSimpleIcon, PlayIcon, PlusIcon, PulseIcon, TrashIcon } from '@phosphor-icons/react';
import { groupTree } from '../../../src/shared/groups';
import { api, errorMessage } from '../api';
import type { CheckType, Service, Settings, SslStatus } from '../types';
import { StatusBadge, timeAgo } from '../components/common';
import { ConfirmButton, PageHeader, toInt, useToast } from './ui';
import { TestResult, type CheckResult } from './TesterSection';
import { t, tItems, confirmDelete, isFa } from '../i18n';
import { num, percent } from '../format';

export const ENGINES: Record<CheckType, string> = {
  direct: t('HTTP(S) request'),
  tcp: t('TCP port'),
  dns: t('DNS record'),
  globalping: t('From many regions (Globalping)'),
  heartbeat: t('Incoming heartbeat (your server calls in)'),
};
const ENGINE_SHORT: Record<CheckType, string> = { direct: 'HTTP', tcp: 'TCP', globalping: 'Globalping', heartbeat: t('Heartbeat'), dns: 'DNS' };
export const METHODS = { GET: 'GET', POST: 'POST', HEAD: 'HEAD' };
export const DNS_RECORDS = { A: t('A (IPv4)'), AAAA: 'AAAA (IPv6)', CNAME: 'CNAME', MX: 'MX (mail)', TXT: 'TXT', NS: 'NS' };
export const PROTOCOLS = { http: 'HTTP / HTTPS', ping: 'ICMP ping' };

interface Form {
  name: string;
  groupName: string;
  checkType: CheckType;
  globalpingType: 'http' | 'ping';
  url: string;
  method: string;
  expectedStatus: string;
  keyword: string;
  headers: string;
  maxRetries: string;
  timeout: string;
  heartbeatInterval: string;
  checkRegions: string;
  showUrl: boolean;
  sslCheck: boolean;
}

const EMPTY: Form = {
  name: '',
  groupName: '',
  checkType: 'direct',
  globalpingType: 'http',
  url: '',
  method: 'GET',
  expectedStatus: '200',
  keyword: '',
  headers: '',
  maxRetries: '1',
  timeout: '10000',
  heartbeatInterval: '300',
  checkRegions: '',
  showUrl: false,
  sslCheck: false,
};

const toForm = (s: Service): Form => ({
  name: s.name,
  groupName: s.groupName || '',
  checkType: s.checkType || 'direct',
  globalpingType: s.globalpingType || 'http',
  url: s.url || s.displayUrl || '',
  method: s.method || 'GET',
  expectedStatus: String(s.expectedStatus || 200),
  keyword: s.keyword || '',
  headers: typeof s.headers === 'object' && s.headers ? JSON.stringify(s.headers) : s.headers || '',
  maxRetries: String(s.maxRetries || 1),
  timeout: String(s.timeout || 10000),
  heartbeatInterval: String(s.heartbeatInterval || 300),
  checkRegions: Array.isArray(s.checkRegions) ? s.checkRegions.join(', ') : s.checkRegions || '',
  showUrl: Boolean(s.showUrl),
  sslCheck: Boolean(s.sslCheck),
});

// One titled block of the service form.
function Part({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-4 rounded-xl border border-kumo-line p-4">
      <header className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-kumo-fill text-kumo-subtle">{icon}</span>
        <div className="grid min-w-0">
          <h3 className="text-sm font-medium">{title}</h3>
          {hint && <p className="text-xs text-kumo-subtle">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

function ServiceDialog({
  groups,
  baseUrl,
  open,
  service,
  source,
  onClose,
  onSaved,
}: {
  groups: Map<string, string[]>;
  baseUrl: string;
  open: boolean;
  service: Service | null;
  source: Service | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setForm(service ? toForm(service) : source ? {
        ...toForm(source), name: source.name + ' (copy)', headers: '', showUrl: false,
      } : EMPTY);
      setResult(null);
      setError('');
    }
  }, [open, service, source]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const isHeartbeat = form.checkType === 'heartbeat';
  const isPing = form.checkType === 'globalping' && form.globalpingType === 'ping';
  const isDns = form.checkType === 'dns';
  const isTcp = form.checkType === 'tcp';
  const showHttp = !isTcp && !isHeartbeat && !isPing && !isDns;

  const headersInvalid = (() => {
    if (isTcp || !form.headers.trim()) return false;
    try {
      JSON.parse(form.headers);
      return false;
    } catch {
      return true;
    }
  })();

  const payload = () => ({
    name: form.name.trim(),
    groupName: form.groupName,
    url: form.url.trim() || `${baseUrl}/api/heartbeat/placeholder`,
    method: isDns ? (form.method in DNS_RECORDS ? form.method : 'A') : form.method in METHODS ? form.method : 'GET',
    expectedStatus: toInt(form.expectedStatus, 200),
    timeout: toInt(form.timeout, 10000),
    maxRetries: toInt(form.maxRetries, 1),
    checkType: form.checkType,
    globalpingType: form.globalpingType,
    keyword: isTcp ? '' : form.keyword,
    headers: isTcp ? '' : form.headers,
    heartbeatInterval: toInt(form.heartbeatInterval, 300),
    checkRegions: form.checkRegions,
    showUrl: form.showUrl,
    sslCheck: !isTcp && !isHeartbeat && form.sslCheck,
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (headersInvalid) return;
    setSaving(true);
    setError('');
    try {
      await api(service ? `/api/services/${service.id}` : '/api/services', {
        method: service ? 'PUT' : 'POST',
        json: payload(),
      });
      toast.success(service ? t('Service updated') : t('Service added'), service?.paused ? t('Monitoring remains paused.') : t('A health check ran right away.'));
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api<CheckResult>('/api/admin/test-check', { method: 'POST', json: payload() }));
    } catch (err) {
      setResult({ isHealthy: false, status: 'unhealthy', responseTime: 0, statusCode: 0, error: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  const clearHistory = async (scope: 'quota' | 'all') => {
    if (!service) return;
    try {
      const { removed } = await api<{ removed: number }>(`/api/admin/monitoring/${service.id}/history/${scope}`, { method: 'DELETE' });
      toast.success(t('History updated'), isFa ? `${num(removed)} رکورد حذف شد.` : `${removed} records removed.`);
      onSaved();
    } catch (err) {
      toast.error(t('Could not clear history'), errorMessage(err));
    }
  };

  const heartbeatUrl = service?.heartbeatToken ? `${baseUrl}/api/heartbeat/${service.heartbeatToken}` : '';

  return (
    <LayerDialog.Root open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <LayerDialog.Content size="lg">
        <LayerDialog.Title>{service ? (isFa ? `ویرایش ${service.name}` : `Edit ${service.name}`) : source ? t('Clone service') : t('Add service')}</LayerDialog.Title>
        <LayerDialog.Description>{service?.paused ? t('Monitoring remains paused.') : source
          ? t('Review the target before saving. Custom headers and public URL visibility are reset.')
          : t('A check runs right after you save.')}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="service-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={error} />}
            <Part icon={<IdentificationBadgeIcon size={18} />} title={t('Identity')} hint={t('How this service appears on the status page')}>
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Input label={t('Name')} required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={t('Payments API')} />
                <Select
                  label={t('Group')}
                  value={form.groupName ? 'group:' + form.groupName : 'none'}
                  onValueChange={(v) => set('groupName', v?.startsWith('group:') ? v.slice(6) : '')}
                  items={tItems({ none: t('No group'), ...Object.fromEntries(Array.from(groups, ([g, path]) => ['group:' + g, path.join(' / ')])) })}
                  description={groups.size ? undefined : t('Create groups in Monitoring → Groups.')}
                />
              </div>
            </Part>

            <Part icon={<CrosshairIcon size={18} />} title={t('Target')} hint={t('What is checked, and how')}>
              <div className={`grid items-start gap-4 ${form.checkType === 'globalping' || isDns ? 'md:grid-cols-2' : ''}`}>
                <Select label={t('Check engine')} value={form.checkType}
                  onValueChange={(v) => set('checkType', (v as CheckType) ?? 'direct')} items={tItems(ENGINES)} />
                {form.checkType === 'globalping' && (
                  <Select label={t('Protocol')} value={form.globalpingType}
                    onValueChange={(v) => set('globalpingType', (v as 'http' | 'ping') ?? 'http')} items={tItems(PROTOCOLS)} />
                )}
                {isDns && (
                  <Select label={t('Record type')} value={form.method in DNS_RECORDS ? form.method : 'A'}
                    onValueChange={(v) => set('method', (v as string) ?? 'A')} items={tItems(DNS_RECORDS)} />
                )}
              </div>
              {isHeartbeat ? (
                <div className="grid items-start gap-4 md:grid-cols-2">
                  <Input label={t('Expected interval (seconds)')} type="number" min={10} dir="ltr"
                    value={form.heartbeatInterval} onChange={(e) => set('heartbeatInterval', e.target.value)}
                    description={t('The service is marked down if no ping arrives within this time.')} />
                  {/* contain: long copy fields must not widen the dialog (its scroll area sizes to content) */}
                  <div className="grid min-w-0 content-start gap-1.5 [contain:inline-size]">
                    <Text bold size="sm">{t('Ping URL')}</Text>
                    {heartbeatUrl ? <ClipboardText text={heartbeatUrl} />
                      : <Text variant="secondary" size="sm">{t('Shown here after you save the service.')}</Text>}
                  </div>
                </div>
              ) : (
                <>
                  <Input
                    description={isTcp ? t('Use a public host and an open TCP port. IPv6 example [2001:db8::1]:443') : undefined}
                    label={isTcp ? t('Host and port') : isPing || isDns ? t('Domain') : 'URL'}
                    required dir="ltr" value={form.url} onChange={(e) => set('url', e.target.value)}
                    placeholder={isTcp ? 'example.com:443' : isPing || isDns ? 'example.com' : 'https://api.example.com/health'}
                  />
                  {isDns && (
                    <Input label={t('Expected value')} required={false} dir="ltr" value={form.keyword}
                      onChange={(e) => set('keyword', e.target.value)} placeholder="203.0.113.10"
                      description={t('Optional. Fails if no record contains this text. Empty: any record passes.')} />
                  )}
                  {form.checkType === 'globalping' && (
                    <Input label={t('Regions')} required={false} value={form.checkRegions}
                      onChange={(e) => set('checkRegions', e.target.value)} placeholder={t('EU, US, DE, Asia')} />
                  )}
                  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-kumo-fill px-3 py-2.5">
                    <Button icon={<FlaskIcon />} onClick={runTest} loading={testing} disabled={!form.url.trim()}>
                      {t('Run test check')}
                    </Button>
                    <Text variant="secondary" size="xs">{t('Runs once now, without saving')}</Text>
                  </div>
                  {result && <TestResult result={result} />}
                </>
              )}
            </Part>

            {!isHeartbeat && (
              <Part icon={<HeartbeatIcon size={18} />} title={t('Healthy when')} hint={t('Rules a check must pass, and when to alert')}>
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  {showHttp && <>
                    <Select label={t('Method')} value={form.method} onValueChange={(v) => set('method', (v as string) ?? 'GET')} items={tItems(METHODS)} />
                    <Input label={t('Expected status')} type="number" dir="ltr" value={form.expectedStatus} onChange={(e) => set('expectedStatus', e.target.value)} />
                  </>}
                  <Input label={t('Timeout (ms)')} type="number" dir="ltr" value={form.timeout} onChange={(e) => set('timeout', e.target.value)} />
                  <Input label={t('Failures before alert')} type="number" dir="ltr" min={1} max={100}
                    value={form.maxRetries} onChange={(e) => set('maxRetries', e.target.value)} />
                </div>
                {showHttp && (
                  <Input label={t('Keyword match')} required={false} value={form.keyword}
                    onChange={(e) => set('keyword', e.target.value)} placeholder={t('status: ok')}
                    description={t('The check fails if the response body does not contain this text.')} />
                )}
                {!isTcp && <Checkbox
                  label={t('Alert before the SSL certificate expires (14, 7, 3 and 1 days ahead)')}
                  checked={form.sslCheck}
                  disabled={!/^https:\/\//i.test(form.url.trim())}
                  onCheckedChange={(v) => set('sslCheck', Boolean(v))}
                />}
              </Part>
            )}

            {showHttp && (
              <Part icon={<SlidersHorizontalIcon size={18} />} title={t('Request')} hint={t('Sent with every check')}>
                <Input label={t('Custom headers (JSON)')} required={false} dir="ltr" value={form.headers}
                  onChange={(e) => set('headers', e.target.value)} placeholder='{"Authorization": "Bearer …"}'
                  error={headersInvalid ? { message: t('Not valid JSON'), match: true } : undefined} />
              </Part>
            )}

            {!isHeartbeat && (
              <Part icon={<EyeIcon size={18} />} title={t('Public page')}>
                <Checkbox
                  label={isTcp ? t('Show the host and port on the public status page') : isDns ? t('Show the domain on the public status page') : t('Show the URL on the public status page')}
                  checked={form.showUrl}
                  onCheckedChange={(v) => set('showUrl', Boolean(v))}
                />
                {service && (
                  <div className="grid gap-1.5">
                    <Text bold size="sm">{t('Status badge')}</Text>
                    <div className="flex flex-wrap items-center gap-3">
                      <img src={`/badge/${service.id}.svg`} alt="" className="h-5" />
                      <div className="min-w-0 flex-1 [contain:inline-size]" dir="ltr">
                        <ClipboardText text={`[![${service.name}](${baseUrl}/badge/${service.id}.svg)](${baseUrl}/monitoring/${service.id})`} />
                      </div>
                    </div>
                  </div>
                )}
              </Part>
            )}
          </form>
          {service && <div className="mt-5 grid gap-3 border-t border-kumo-line pt-4">
            <Text bold size="sm">{t('Monitoring history')}</Text>
            <div className="flex flex-wrap gap-2">
              <ConfirmButton title={isFa ? `خطاهای محدودیت پایش ${service.name} حذف شود؟` : `Remove monitoring limit errors for ${service.name}?`}
                description={t('Only Globalping API rate limits and Worker subrequest limit errors will be deleted. Responses from the target are kept. This cannot be undone.')}
                confirmLabel={t('Remove quota errors')} onConfirm={() => clearHistory('quota')}>
                {t('Remove monitoring limit errors')}
              </ConfirmButton>
              <ConfirmButton title={isFa ? `کل تاریخچه ${service.name} پاک شود؟` : `Clear all history for ${service.name}?`}
                description={t('Permanently delete all check results and uptime statistics for this service. Monitoring settings are kept.')}
                confirmLabel={t('Delete all checks')} onConfirm={() => clearHistory('all')}>
                {t('Clear all history')}
              </ConfirmButton>
            </div>
          </div>}
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="service-form" loading={saving} disabled={headersInvalid}>
            {service ? t('Save changes') : t('Add service')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

function SslLine({ status, onCheck }: { status?: SslStatus; onCheck: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    await onCheck();
    setBusy(false);
  };
  const days = status?.expiresAt ? Math.floor((Date.parse(status.expiresAt) - Date.now()) / 86_400_000) : null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2">
      {days === null ? (
        <Text variant="secondary" size="xs" truncate>{status?.error ? `SSL: ${status.error}` : t('SSL: not checked yet')}</Text>
      ) : (
        <span className={`whitespace-nowrap text-xs ${days <= 14 ? 'text-kumo-danger' : 'text-kumo-subtle'}`}>
          {days < 0 ? t('SSL certificate expired') : isFa ? `انقضای SSL تا ${num(days)} روز دیگر` : `SSL expires in ${days} days`}
        </span>
      )}
      <Button size="xs" variant="ghost" loading={busy} onClick={run}>{t('Check now')}</Button>
    </div>
  );
}

export function ServicesSection({ settings }: { settings: Settings }) {
  const toast = useToast();
  const [moving, setMoving] = useState(false);
  const [services, setServices] = useState<Service[] | null>(null);
  const [ssl, setSsl] = useState<Record<string, SslStatus>>({});
  const [editing, setEditing] = useState<Service | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, certs] = await Promise.all([
        api<Service[]>('/api/services'),
        api<Record<string, SslStatus>>('/api/admin/ssl').catch(() => ({})),
      ]);
      setServices(list);
      setSsl(certs);
    } catch (err) {
      toast.error(t('Could not load services'), errorMessage(err));
      setServices((s) => s ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const groups = new Map<string, Service[]>();
  for (const service of services ?? []) {
    const group = service.groupName || '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(service);
  }

  const tree = groupTree([...(settings.serviceGroups ?? []), ...[...groups.keys()].filter(Boolean)], settings.groupParents);
  const paths = new Map(tree.order.map(g => [g, tree.paths.get(g)!]));

  // One table per root. Each exact group owns a separate reorderable block.
  const tables = new Map<string, { group: string; rows: Service[] }[]>();
  for (const [group, rows] of groups) {
    const root = paths.get(group)?.[0] ?? '';
    if (!tables.has(root)) tables.set(root, []);
    tables.get(root)!.push({ group, rows });
  }

  // Drag a row by its handle: drop on the top half of a row to go before it, the bottom half to go after.
  const [drag, setDrag] = useState<{ id: string; group: string } | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  async function drop(group: string, rows: Service[], index: number) {
    const d = drag;
    setDrag(null);
    setOver(null);
    if (!d || moving) return;
    const order = rows.map(s => s.id).filter(id => id !== d.id);
    const from = rows.findIndex(s => s.id === d.id);
    order.splice(from !== -1 && from < index ? index - 1 : index, 0, d.id);
    if (d.group === group && order.every((id, i) => id === rows[i].id)) return;
    setMoving(true);
    try {
      await api('/api/admin/service-order', { method: 'PUT', json: { group, order, moved: d.group === group ? undefined : d.id } });
      await load();
    } catch (err) {
      toast.error(t('Could not reorder services'), errorMessage(err));
    } finally {
      setMoving(false);
    }
  }

  const [source, setSource] = useState<Service | null>(null);
  const [toggling, setToggling] = useState(false);
  const toggleMonitoring = async (s: Service) => {
    setToggling(true);
    try {
      await api(`/api/admin/monitoring/${s.id}`, { method: 'PUT', json: { paused: !s.paused } });
      await load();
      toast.success(s.paused ? t('Monitoring resumed') : t('Monitoring paused'),
        s.paused ? t('Checks resume on the next scheduled run.') : t('Hidden from the status page. History retained.'));
    } catch (err) {
      toast.error(t('Could not change monitoring'), errorMessage(err));
    } finally {
      setToggling(false);
    }
  };

  const openDialog = (s: Service | null, clone: Service | null = null) => {
    setSource(clone);
    setEditing(s);
    setOpen(true);
  };

  const checkSsl = async (s: Service) => {
    try {
      const status = await api<SslStatus>(`/api/admin/ssl/${s.id}/check`, { method: 'POST' });
      setSsl((m) => ({ ...m, [s.id]: status }));
      if (status.error) toast.error(t('Certificate check failed'), status.error);
    } catch (err) {
      toast.error(t('Certificate check failed'), errorMessage(err));
    }
  };

  const remove = async (s: Service) => {
    try {
      await api(`/api/services/${s.id}`, { method: 'DELETE' });
      toast.success(`Deleted ${s.name}`);
      load();
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title={t('Services')}
        description={t('HTTP, TCP, ping and heartbeat monitors. Checks run every minute.')}
        action={
          <div className="flex gap-2">
            <Button icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/export/csv')}>
              {t('Export SLA report')}
            </Button>
            <Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>
              {t('Add service')}
            </Button>
          </div>
        }
      />

      {services === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : services.length === 0 ? (
        <Empty
          icon={<PulseIcon size={48} />}
          title={t('No services yet')}
          description={t('Add a URL, host or heartbeat to start monitoring.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>{t('Add service')}</Button>}
        />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-8">
          {[...tables].map(([root, blocks]) => (
            <section key={root} className="grid min-w-0 grid-cols-1 gap-3">
              <h2 className="break-words font-medium">
                {root || 'Ungrouped'} <span className="text-sm font-normal text-kumo-subtle">{num(blocks.reduce((n, b) => n + b.rows.length, 0))}</span>
              </h2>
              <LayerCard className="overflow-x-auto p-0" dir="ltr">
                {/* Fixed widths so the columns line up across every group's table. */}
                <Table className="w-full min-w-[880px] table-fixed">
                  <colgroup>
                    <col />
                    <col className="w-28" />
                    <col className="w-28" />
                    <col className="w-28" />
                    <col className="w-36" />
                    <col className="w-72" />
                  </colgroup>
                  <Table.Header>
                    <Table.Row>
                      <Table.Head>{t('Service')}</Table.Head>
                      <Table.Head>{t('Engine')}</Table.Head>
                      <Table.Head>{t('Uptime')}</Table.Head>
                      <Table.Head className="whitespace-nowrap">{t('Last check')}</Table.Head>
                      <Table.Head>{t('Status')}</Table.Head>
                      <Table.Head><span className="sr-only">{t('Actions')}</span></Table.Head>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {blocks.map(({ group, rows }) => (
                      <Fragment key={group}>
                        {group !== root && (
                          <Table.Row>
                            <Table.Cell colSpan={6} className="bg-kumo-fill">
                              <span className="font-medium">{paths.get(group)?.slice(1).join(' / ')}</span>
                              <span className="text-xs font-normal text-kumo-subtle"> {num(rows.length)}</span>
                            </Table.Cell>
                          </Table.Row>
                        )}
                        {rows.map((s, index) => (
                          <Table.Row key={s.id} draggable={drag?.id === s.id}
                            className={`${drag?.id === s.id ? 'opacity-40' : ''} ${over?.id === s.id ? (over.after ? 'shadow-[inset_0_-2px_0_var(--color-kumo-brand)]' : 'shadow-[inset_0_2px_0_var(--color-kumo-brand)]') : ''}`}
                            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.id); }}
                            onDragEnd={() => { setDrag(null); setOver(null); }}
                            onDragOver={(e) => {
                              if (!drag) return;
                              e.preventDefault();
                              const r = e.currentTarget.getBoundingClientRect();
                              const after = e.clientY > r.top + r.height / 2;
                              if (over?.id !== s.id || over.after !== after) setOver({ id: s.id, after });
                            }}
                            onDrop={(e) => { e.preventDefault(); drop(group, rows, over?.id === s.id && over.after ? index + 1 : index); }}>
                            <Table.Cell>
                              <div className="grid min-w-0 gap-0.5">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span role="button" tabIndex={-1} aria-label={`${t('Drag to reorder')} ${s.name}`} title={t('Drag to reorder')}
                                    className={`-ms-1 grid size-7 shrink-0 place-items-center rounded-md text-kumo-subtle hover:bg-kumo-fill ${moving ? 'cursor-wait' : 'cursor-grab active:cursor-grabbing'}`}
                                    onPointerDown={() => !moving && setDrag({ id: s.id, group })}
                                    onPointerUp={() => setDrag(d => d?.id === s.id && !over ? null : d)}>
                                    <DotsSixVerticalIcon size={20} weight="bold" />
                                  </span>
                                  <Text bold truncate>{s.name}</Text>
                                </div>
                              </div>
                            </Table.Cell>
                            <Table.Cell>
                              <Text size="sm">{t(ENGINE_SHORT[s.checkType] ?? s.checkType)}</Text>
                              {(s.consecutiveFails ?? 0) > 0 && (
                                <Text variant="error" size="xs">
                                  {isFa ? `${num(s.consecutiveFails ?? 0)} خطای پیاپی${(s.maxRetries ?? 1) > 1 ? ` · هشدار پس از ${num(s.maxRetries ?? 1)}` : ''}`
                                    : `${s.consecutiveFails} failed in a row${(s.maxRetries ?? 1) > 1 ? ` · alerts after ${s.maxRetries}` : ''}`}
                                </Text>
                              )}
                            </Table.Cell>
                            <Table.Cell>{percent(s.uptime ?? 0)}</Table.Cell>
                            <Table.Cell>{timeAgo(s.lastCheckedAt)}</Table.Cell>
                            <Table.Cell>{s.paused ? <Text size="sm">{t('Paused')}</Text> : <StatusBadge status={s.lastStatus} />}</Table.Cell>
                            <Table.Cell>
                              <div className="flex justify-end gap-0.5">
                                <Button variant="ghost" shape="square" icon={s.paused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
                                  title={s.paused ? t('Resume monitoring') : t('Pause monitoring')}
                                  aria-label={`${s.paused ? t('Resume') : t('Pause')} ${s.name}`}
                                  disabled={toggling} onClick={() => toggleMonitoring(s)} />
                                <Button variant="ghost" shape="square" icon={<CopyIcon size={20} />} title={t('Clone service')}
                                  aria-label={`Clone ${s.name}`} onClick={() => openDialog(null, s)} />
                                <Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />} title={t('Edit')}
                                  aria-label={`${t('Edit')} ${s.name}`} onClick={() => openDialog(s)} />
                                <ConfirmButton
                                  variant="ghost"
                                  size="base"
                                  icon={<TrashIcon size={20} />}
                                  label={`${t('Delete')} ${s.name}`}
                                  title={confirmDelete(s.name)}
                                  description={t('Monitoring stops and the service leaves the status page. This cannot be undone.')}
                                  confirmLabel={t('Delete service')}
                                  onConfirm={() => remove(s)}
                                >
                                  {t('Delete')}
                                </ConfirmButton>
                              </div>
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Fragment>
                    ))}
                  </Table.Body>
                </Table>
              </LayerCard>
            </section>
          ))}
        </div>
      )}

      <ServiceDialog
        baseUrl={settings.baseUrl || location.origin}
        groups={paths}
        open={open} service={editing} source={source} onClose={() => setOpen(false)} onSaved={load} />
    </>
  );
}
