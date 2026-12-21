import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Badge,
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
import { DownloadSimpleIcon, FlaskIcon, PlusIcon, PulseIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { CheckType, Service, Settings, SslStatus } from '../types';
import { StatusBadge, timeAgo } from '../components/common';
import { ConfirmButton, PageHeader, toInt, useToast } from './ui';
import { TestResult, type CheckResult } from './TesterSection';

export const ENGINES: Record<CheckType, string> = {
  direct: 'Direct from Worker',
  globalping: 'Globalping multi-region',
  heartbeat: 'Heartbeat (passive ping)',
  dns: 'DNS resolution',
};
const ENGINE_SHORT: Record<CheckType, string> = { direct: 'Direct', globalping: 'Globalping', heartbeat: 'Heartbeat', dns: 'DNS' };
export const METHODS = { GET: 'GET', POST: 'POST', HEAD: 'HEAD' };
export const DNS_RECORDS = { A: 'A (IPv4)', AAAA: 'AAAA (IPv6)', CNAME: 'CNAME', MX: 'MX (mail)', TXT: 'TXT', NS: 'NS' };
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
  showUrl: true,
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

function ServiceDialog({
  groups,
  baseUrl,
  open,
  service,
  onClose,
  onSaved,
}: {
  groups: string[];
  baseUrl: string;
  open: boolean;
  service: Service | null;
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
      setForm(service ? toForm(service) : EMPTY);
      setResult(null);
      setError('');
    }
  }, [open, service]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const isHeartbeat = form.checkType === 'heartbeat';
  const isPing = form.checkType === 'globalping' && form.globalpingType === 'ping';
  const isDns = form.checkType === 'dns';
  const showHttp = !isHeartbeat && !isPing && !isDns;

  const headersInvalid = (() => {
    if (!form.headers.trim()) return false;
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
    keyword: form.keyword,
    headers: form.headers,
    heartbeatInterval: toInt(form.heartbeatInterval, 300),
    checkRegions: form.checkRegions,
    showUrl: form.showUrl,
    sslCheck: !isHeartbeat && form.sslCheck,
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
      toast.success(service ? 'Service updated' : 'Service added', 'A health check ran right away.');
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

  const heartbeatUrl = service?.heartbeatToken ? `${baseUrl}/api/heartbeat/${service.heartbeatToken}` : '';

  return (
    <LayerDialog.Root open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <LayerDialog.Content size="lg">
        <LayerDialog.Title>{service ? `Edit ${service.name}` : 'Add service'}</LayerDialog.Title>
        <LayerDialog.Description>A check runs right after you save.</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="service-form" onSubmit={submit} className="grid gap-5">
            {error && <Banner variant="error" size="sm" description={error} />}
            <div className="grid items-start gap-4 md:grid-cols-2">
              <Input label="Name" required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Payments API" />
              <Select
                label="Group"
                value={form.groupName ? 'group:' + form.groupName : 'none'}
                onValueChange={(v) => set('groupName', v?.startsWith('group:') ? v.slice(6) : '')}
                items={{ none: 'No group', ...Object.fromEntries(groups.map(g => ['group:' + g, g])) }}
                description={groups.length ? undefined : 'Create groups in Monitoring → Groups.'}
              />
              <Select
                label="Check engine"
                value={form.checkType}
                onValueChange={(v) => set('checkType', (v as CheckType) ?? 'direct')}
                items={ENGINES}
              />
              {form.checkType === 'globalping' && (
                <Select
                  label="Protocol"
                  value={form.globalpingType}
                  onValueChange={(v) => set('globalpingType', (v as 'http' | 'ping') ?? 'http')}
                  items={PROTOCOLS}
                />
              )}
            </div>

            {isHeartbeat ? (
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Input
                  label="Expected interval (seconds)"
                  type="number"
                  min={10}
                  value={form.heartbeatInterval}
                  onChange={(e) => set('heartbeatInterval', e.target.value)}
                  description="The service is marked down if no ping arrives within this time."
                />
                {/* contain: long copy fields must not widen the dialog (its scroll area sizes to content) */}
                <div className="grid min-w-0 content-start gap-1.5 [contain:inline-size]">
                  <Text bold size="sm">Ping URL</Text>
                  {heartbeatUrl ? (
                    <ClipboardText text={heartbeatUrl} />
                  ) : (
                    <Text variant="secondary" size="sm">Shown here after you save the service.</Text>
                  )}
                </div>
              </div>
            ) : (
              <>
                <Input
                  label={isPing || isDns ? 'Domain' : 'URL'}
                  required
                  value={form.url}
                  onChange={(e) => set('url', e.target.value)}
                  placeholder={isPing || isDns ? 'example.com' : 'https://api.example.com/health'}
                />
                {isDns && (
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Select
                      label="Record type"
                      value={form.method in DNS_RECORDS ? form.method : 'A'}
                      onValueChange={(v) => set('method', (v as string) ?? 'A')}
                      items={DNS_RECORDS}
                    />
                    <Input
                      label="Expected value"
                      required={false}
                      value={form.keyword}
                      onChange={(e) => set('keyword', e.target.value)}
                      placeholder="203.0.113.10"
                      description="Optional. Fails if no record contains this text. Empty: any record passes."
                    />
                  </div>
                )}
                <div className="grid items-start gap-4 md:grid-cols-3">
                  {showHttp && (
                    <>
                      <Select label="Method" value={form.method} onValueChange={(v) => set('method', (v as string) ?? 'GET')} items={METHODS} />
                      <Input label="Expected status" type="number" value={form.expectedStatus} onChange={(e) => set('expectedStatus', e.target.value)} />
                    </>
                  )}
                  <Input label="Timeout (ms)" type="number" value={form.timeout} onChange={(e) => set('timeout', e.target.value)} />
                  <Input
                    label="Failures before alert"
                    type="number"
                    min={1}
                    max={100}
                    value={form.maxRetries}
                    onChange={(e) => set('maxRetries', e.target.value)}
                  />
                  {form.checkType === 'globalping' && (
                    <Input
                      label="Regions"
                      required={false}
                      value={form.checkRegions}
                      onChange={(e) => set('checkRegions', e.target.value)}
                      placeholder="EU, US, DE, Asia"
                    />
                  )}
                </div>
                {showHttp && (
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <Input
                      label="Keyword match"
                      required={false}
                      value={form.keyword}
                      onChange={(e) => set('keyword', e.target.value)}
                      placeholder="status: ok"
                      description="The check fails if the response body does not contain this text."
                    />
                    <Input
                      label="Custom headers (JSON)"
                      required={false}
                      value={form.headers}
                      onChange={(e) => set('headers', e.target.value)}
                      placeholder='{"Authorization": "Bearer …"}'
                      error={headersInvalid ? { message: 'Not valid JSON', match: true } : undefined}
                    />
                  </div>
                )}
                <Checkbox
                  label={isDns ? 'Show the domain on the public status page' : 'Show the URL on the public status page'}
                  checked={form.showUrl}
                  onCheckedChange={(v) => set('showUrl', Boolean(v))}
                />
                <Checkbox
                  label="Alert before the SSL certificate expires (14, 7, 3 and 1 days ahead)"
                  checked={form.sslCheck}
                  disabled={!/^https:\/\//i.test(form.url.trim())}
                  onCheckedChange={(v) => set('sslCheck', Boolean(v))}
                />
                {service && (
                  <div className="grid gap-1.5">
                    <Text bold size="sm">Status badge</Text>
                    <div className="flex flex-wrap items-center gap-3">
                      <img src={`/badge/${service.id}.svg`} alt="" className="h-5" />
                      <div className="min-w-0 flex-1 [contain:inline-size]">
                        <ClipboardText text={`[![${service.name}](${baseUrl}/badge/${service.id}.svg)](${baseUrl}/monitoring/${service.id})`} />
                      </div>
                    </div>
                  </div>
                )}
                <div className="grid gap-3">
                  <div>
                    <Button icon={<FlaskIcon />} onClick={runTest} loading={testing} disabled={!form.url.trim()}>
                      Run test check
                    </Button>
                  </div>
                  {result && <TestResult result={result} />}
                </div>
              </>
            )}
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel="Cancel">
          <LayerDialog.Action type="submit" form="service-form" loading={saving} disabled={headersInvalid}>
            {service ? 'Save changes' : 'Add service'}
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
    <div className="flex items-center gap-2">
      {days === null ? (
        <Text variant="secondary" size="xs">{status?.error ? `SSL: ${status.error}` : 'SSL: not checked yet'}</Text>
      ) : (
        <Text size="xs" variant={days <= 14 ? 'error' : 'secondary'}>
          {days < 0 ? 'SSL certificate expired' : `SSL expires in ${days} days`}
        </Text>
      )}
      <Button size="xs" variant="ghost" loading={busy} onClick={run}>Check now</Button>
    </div>
  );
}

export function ServicesSection({ settings }: { settings: Settings }) {
  const toast = useToast();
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
      toast.error('Could not load services', errorMessage(err));
      setServices((s) => s ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const openDialog = (s: Service | null) => {
    setEditing(s);
    setOpen(true);
  };

  const checkSsl = async (s: Service) => {
    try {
      const status = await api<SslStatus>(`/api/admin/ssl/${s.id}/check`, { method: 'POST' });
      setSsl((m) => ({ ...m, [s.id]: status }));
      if (status.error) toast.error('Certificate check failed', status.error);
    } catch (err) {
      toast.error('Certificate check failed', errorMessage(err));
    }
  };

  const remove = async (s: Service) => {
    try {
      await api(`/api/services/${s.id}`, { method: 'DELETE' });
      toast.success(`Deleted ${s.name}`);
      load();
    } catch (err) {
      toast.error('Delete failed', errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="Services"
        description="HTTP, ping and heartbeat monitors. Checks run every minute."
        action={
          <div className="flex gap-2">
            <Button icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/export/csv')}>
              Export SLA report
            </Button>
            <Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>
              Add service
            </Button>
          </div>
        }
      />

      {services === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : services.length === 0 ? (
        <Empty
          icon={<PulseIcon size={48} />}
          title="No services yet"
          description="Add a URL, host or heartbeat to start monitoring."
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>Add service</Button>}
        />
      ) : (
        <LayerCard className="p-0">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Service</Table.Head>
                <Table.Head>Engine</Table.Head>
                <Table.Head>Uptime</Table.Head>
                <Table.Head className="whitespace-nowrap">Last check</Table.Head>
                <Table.Head>Status</Table.Head>
                <Table.Head><span className="sr-only">Actions</span></Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {services.map((s) => (
                <Table.Row key={s.id}>
                  <Table.Cell className="max-w-xs">
                    <div className="grid gap-0.5">
                      <div className="flex items-center gap-2">
                        <Text bold truncate>{s.name}</Text>
                        {s.groupName && <Badge variant="neutral">{s.groupName}</Badge>}
                      </div>
                      <Text variant="mono-secondary" truncate>
                        {s.checkType === 'heartbeat' ? `heartbeat/${s.heartbeatToken ?? ''}` : s.url}
                      </Text>
                      {s.sslCheck && <SslLine status={ssl[s.id]} onCheck={() => checkSsl(s)} />}
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <Text size="sm">{ENGINE_SHORT[s.checkType] ?? s.checkType}</Text>
                    {(s.consecutiveFails ?? 0) > 0 && (
                      <Text variant="error" size="xs">
                        {s.consecutiveFails} failed in a row{(s.maxRetries ?? 1) > 1 ? ` · alerts after ${s.maxRetries}` : ''}
                      </Text>
                    )}
                  </Table.Cell>
                  <Table.Cell>{(s.uptime ?? 0).toFixed(2)}%</Table.Cell>
                  <Table.Cell>{timeAgo(s.lastCheckedAt)}</Table.Cell>
                  <Table.Cell><StatusBadge status={s.lastStatus} /></Table.Cell>
                  <Table.Cell>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" onClick={() => openDialog(s)}>Edit</Button>
                      <ConfirmButton
                        title={`Delete ${s.name}?`}
                        description="Monitoring stops and the service leaves the status page. This cannot be undone."
                        confirmLabel="Delete service"
                        onConfirm={() => remove(s)}
                      >
                        Delete
                      </ConfirmButton>
                    </div>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>
      )}

      <ServiceDialog
        baseUrl={settings.baseUrl || location.origin}
        groups={[...new Set([...(settings.serviceGroups ?? []), ...(services ?? []).flatMap(s => s.groupName ? [s.groupName] : [])])].sort()}
        open={open} service={editing} onClose={() => setOpen(false)} onSaved={load} />
    </>
  );
}
