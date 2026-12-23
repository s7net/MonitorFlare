import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
  Tooltip,
} from '@cloudflare/kumo';
import { BroomIcon, CopyIcon, DotsSixVerticalIcon, EraserIcon, GlobeHemisphereEastIcon, GlobeIcon, HeartbeatIcon, PlugsConnectedIcon, TreeStructureIcon, DownloadSimpleIcon, FlaskIcon, PauseIcon, PencilSimpleIcon, PlayIcon, PlusIcon, PulseIcon, TrashIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { groupTree } from '../../../src/shared/groups';
import { CHECK_BUDGET, checkCost, planRounds } from '../../../src/shared/budget';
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

// One block of the service form: a small heading, then its fields.
function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-4 border-t border-kumo-line pt-6 first:border-t-0 first:pt-0">
      <div className="grid gap-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint && <p className="text-[13px] text-kumo-subtle">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

// The check types as cards, so the choice reads at a glance.
const ENGINE_CARDS: { type: CheckType; icon: ReactNode; title: string; hint: string }[] = [
  { type: 'direct', icon: <GlobeIcon size={20} />, title: t('Website or API'), hint: t('HTTP(S) request') },
  { type: 'tcp', icon: <PlugsConnectedIcon size={20} />, title: t('Server port'), hint: t('TCP port') },
  { type: 'dns', icon: <TreeStructureIcon size={20} />, title: t('Domain'), hint: t('DNS record') },
  { type: 'globalping', icon: <GlobeHemisphereEastIcon size={20} />, title: t('Many regions'), hint: 'Globalping' },
  { type: 'heartbeat', icon: <HeartbeatIcon size={20} />, title: t('Heartbeat'), hint: t('Your server calls in') },
];

function ServiceDialog({
  groups,
  baseUrl,
  open,
  service,
  source,
  onClose,
  onSaved,
  appearance,
  saveAppearance,
}: {
  appearance: NonNullable<Settings['serviceAppearance']>;
  saveAppearance: (next: NonNullable<Settings['serviceAppearance']>) => Promise<boolean>;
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
  // Logo and flag live in settings.serviceAppearance, keyed by service id, not on the service row.
  const [logo, setLogo] = useState('');
  const [country, setCountry] = useState('');
  const [logoError, setLogoError] = useState('');

  useEffect(() => {
    if (open) {
      const look = appearance[(service ?? source)?.id ?? ''] ?? {};
      setLogo(look.logo ?? '');
      setCountry(look.country ?? '');
      setLogoError('');
      setForm(service ? toForm(service) : source ? {
        ...toForm(source), name: source.name + ' (copy)', headers: '', showUrl: false,
      } : EMPTY);
      setResult(null);
      setError('');
    }
  }, [open, service, source]); // eslint-disable-line react-hooks/exhaustive-deps

  function chooseLogo(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 65536) {
      setLogoError(t('Choose a PNG, JPEG or WebP up to 64 KB.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { setLogo(String(reader.result)); setLogoError(''); };
    reader.onerror = () => setLogoError(t('Could not read this file.'));
    reader.readAsDataURL(file);
  }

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
      const res = await api<{ service?: { id: string } }>(service ? `/api/services/${service.id}` : '/api/services', {
        method: service ? 'PUT' : 'POST',
        json: payload(),
      });
      const id = service?.id ?? res?.service?.id;
      const before = id ? appearance[id] ?? {} : {};
      const look = { logo: logo.trim(), country: country.trim().toUpperCase() };
      if (id && (look.logo !== (before.logo ?? '') || look.country !== (before.country ?? ''))) {
        const next = { ...appearance };
        if (look.logo || look.country) next[id] = look; else delete next[id];
        await saveAppearance(next);
      }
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

  const heartbeatUrl = service?.heartbeatToken ? `${baseUrl}/api/heartbeat/${service.heartbeatToken}` : '';

  return (
    <LayerDialog.Root open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <LayerDialog.Content size="lg">
        <LayerDialog.Title>{service ? (isFa ? `ویرایش ${service.name}` : `Edit ${service.name}`) : source ? t('Clone service') : t('Add service')}</LayerDialog.Title>
        <LayerDialog.Description>{service?.paused ? t('Monitoring remains paused.') : source
          ? t('Review the target before saving. Custom headers and public URL visibility are reset.')
          : t('A check runs right after you save.')}</LayerDialog.Description>
        <LayerDialog.Body>
          <form id="service-form" onSubmit={submit} className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="grid min-w-0 gap-6">
              {error && <Banner variant="error" size="sm" description={error} />}
              <Part title={t('What to monitor')}>
                <div role="radiogroup" aria-label={t('Check engine')} className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
                  {ENGINE_CARDS.map(c => {
                    const on = form.checkType === c.type;
                    return (
                      <button key={c.type} type="button" role="radio" aria-checked={on} onClick={() => set('checkType', c.type)}
                        className={`grid content-start gap-2 rounded-xl border p-3 text-start transition-colors ${on ? 'border-kumo-contrast bg-kumo-fill' : 'border-kumo-line hover:bg-kumo-fill'}`}>
                        <span className={on ? 'text-kumo-default' : 'text-kumo-subtle'}>{c.icon}</span>
                        <span className="grid gap-0.5">
                          <span className="text-sm font-medium">{c.title}</span>
                          <span className="text-xs text-kumo-subtle">{c.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Part>

              <Part title={t('Identity')}>
                <div className="grid items-start gap-4 sm:grid-cols-2">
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

              <Part title={t('Target')}>
                {isHeartbeat ? (
                  <div className="grid items-start gap-4 sm:grid-cols-2">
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
                    <div className={`grid items-start gap-4 ${form.checkType === 'globalping' || isDns ? 'sm:grid-cols-[minmax(0,1fr)_12rem]' : ''}`}>
                      <Input
                        description={isTcp ? t('Use a public host and an open TCP port. IPv6 example [2001:db8::1]:443') : undefined}
                        label={isTcp ? t('Host and port') : isPing || isDns ? t('Domain') : 'URL'}
                        required dir="ltr" value={form.url} onChange={(e) => set('url', e.target.value)}
                        placeholder={isTcp ? 'example.com:443' : isPing || isDns ? 'example.com' : 'https://api.example.com/health'}
                      />
                      {form.checkType === 'globalping' && (
                        <Select label={t('Protocol')} value={form.globalpingType}
                          onValueChange={(v) => set('globalpingType', (v as 'http' | 'ping') ?? 'http')} items={tItems(PROTOCOLS)} />
                      )}
                      {isDns && (
                        <Select label={t('Record type')} value={form.method in DNS_RECORDS ? form.method : 'A'}
                          onValueChange={(v) => set('method', (v as string) ?? 'A')} items={tItems(DNS_RECORDS)} />
                      )}
                    </div>
                    {isDns && (
                      <Input label={t('Expected value')} required={false} dir="ltr" value={form.keyword}
                        onChange={(e) => set('keyword', e.target.value)} placeholder="203.0.113.10"
                        description={t('Optional. Fails if no record contains this text. Empty: any record passes.')} />
                    )}
                    {form.checkType === 'globalping' && (
                      <Input label={t('Regions')} required={false} value={form.checkRegions}
                        onChange={(e) => set('checkRegions', e.target.value)} placeholder={t('EU, US, DE, Asia')} />
                    )}
                  </>
                )}
              </Part>

              {!isHeartbeat && (
                <Part title={t('Healthy when')} hint={t('Rules a check must pass, and when to alert')}>
                  <div className={`grid items-start gap-4 grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]`}>
                    {showHttp && <>
                      <Select label={t('Method')} value={form.method} onValueChange={(v) => set('method', (v as string) ?? 'GET')} items={tItems(METHODS)} />
                      <Input label={t('Expected status')} type="number" dir="ltr" value={form.expectedStatus} onChange={(e) => set('expectedStatus', e.target.value)} />
                    </>}
                    <Input label={t('Timeout (ms)')} type="number" dir="ltr" value={form.timeout} onChange={(e) => set('timeout', e.target.value)} />
                    <Input label={t('Failures before alert')} type="number" dir="ltr" min={1} max={100}
                      value={form.maxRetries} onChange={(e) => set('maxRetries', e.target.value)} />
                  </div>
                  {showHttp && (
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      <Input label={t('Keyword match')} required={false} value={form.keyword}
                        onChange={(e) => set('keyword', e.target.value)} placeholder={t('status: ok')}
                        description={t('The check fails if the response body does not contain this text.')} />
                      <Input label={t('Custom headers (JSON)')} required={false} dir="ltr" value={form.headers}
                        onChange={(e) => set('headers', e.target.value)} placeholder='{"Authorization": "Bearer …"}'
                        error={headersInvalid ? { message: t('Not valid JSON'), match: true } : undefined} />
                    </div>
                  )}
                  {!isTcp && <Checkbox
                    label={t('Alert before the SSL certificate expires (14, 7, 3 and 1 days ahead)')}
                    checked={form.sslCheck}
                    disabled={!/^https:\/\//i.test(form.url.trim())}
                    onCheckedChange={(v) => set('sslCheck', Boolean(v))}
                  />}
                </Part>
              )}
            </div>

            {/* What visitors will see, kept in view while the form scrolls. */}
            <aside className="grid gap-4 md:sticky md:top-0">
              <div className="grid gap-3 rounded-xl border border-kumo-line bg-kumo-recessed p-4">
                <span className="text-xs text-kumo-subtle">{t('On the status page')}</span>
                <div className="grid gap-2 rounded-lg border border-kumo-line bg-kumo-base p-3">
                  <div className="flex min-w-0 items-center gap-2">
                    {logo && <img className="size-5 rounded object-contain" alt="" referrerPolicy="no-referrer" src={logo} onError={() => setLogoError(t('Could not display this logo.'))} />}
                    {/^[A-Z]{2}$/i.test(country) && <span aria-hidden>{String.fromCodePoint(...Array.from(country.toUpperCase(), c => c.charCodeAt(0) + 127397))}</span>}
                    <span className={`size-2 shrink-0 rounded-full ${result && !result.isHealthy ? 'bg-kumo-danger' : 'bg-kumo-success'}`} />
                    <span className="truncate text-sm font-medium">{form.name.trim() || t('Payments API')}</span>
                  </div>
                  {form.showUrl && !isHeartbeat && form.url.trim() && <bdi className="truncate text-xs text-kumo-subtle" dir="ltr">{form.url.trim()}</bdi>}
                  <div className="flex gap-[2px]" aria-hidden>
                    {Array.from({ length: 24 }, (_, i) => <span key={i} className={`h-5 flex-1 rounded-[2px] ${i > 19 ? 'bg-kumo-success' : 'bg-kumo-fill'}`} />)}
                  </div>
                </div>
                {!isHeartbeat && <Checkbox
                  label={isTcp ? t('Show the host and port on the public status page') : isDns ? t('Show the domain on the public status page') : t('Show the URL on the public status page')}
                  checked={form.showUrl}
                  onCheckedChange={(v) => set('showUrl', Boolean(v))}
                />}
              </div>

              <div className="grid gap-3 rounded-xl border border-kumo-line p-4">
                <span className="text-xs text-kumo-subtle">{t('Logo and flag')}</span>
                {logo.startsWith('data:') ? (
                  <div className="flex items-center gap-2">
                    <img className="size-8 rounded object-contain" alt="" src={logo} />
                    <Button size="sm" onClick={() => setLogo('')}>{t('Remove logo')}</Button>
                  </div>
                ) : (
                  <div className="ltr-field"><Input label={t('Logo URL')} type="url" required={false} value={logo} onChange={(e) => setLogo(e.target.value)} /></div>
                )}
                {/* A plain button instead of the browser's file input, which is always in English. */}
                <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-kumo-line px-3 py-1.5 text-sm hover:bg-kumo-fill">
                  <UploadSimpleIcon size={16} className="text-kumo-subtle" />{t('Upload logo (up to 64 KB)')}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) chooseLogo(f); e.target.value = ''; }} />
                </label>
                {logoError && <span role="alert" className="text-xs text-kumo-danger">{logoError}</span>}
                <div className="ltr-field"><Input label={t('Country code')} required={false} placeholder="IR" pattern="[A-Za-z]{2}" maxLength={2}
                  value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} /></div>
              </div>

              {!isHeartbeat && (
                <div className="grid gap-3 rounded-xl border border-kumo-line p-4">
                  <span className="text-xs text-kumo-subtle">{t('Runs once now, without saving')}</span>
                  <Button icon={<FlaskIcon />} onClick={runTest} loading={testing} disabled={!form.url.trim()}>
                    {t('Run test check')}
                  </Button>
                  {result && <TestResult result={result} />}
                </div>
              )}

              {service && (
                <div className="grid gap-2 rounded-xl border border-kumo-line p-4">
                  <span className="text-xs text-kumo-subtle">{t('Status badge')}</span>
                  <img src={`/badge/${service.id}.svg`} alt="" className="h-5 w-fit" />
                  <div className="min-w-0 [contain:inline-size]" dir="ltr">
                    <ClipboardText text={`[![${service.name}](${baseUrl}/badge/${service.id}.svg)](${baseUrl}/monitoring/${service.id})`} />
                  </div>
                </div>
              )}
            </aside>
          </form>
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

/** How much of one cron run's external requests the checks use, and how often each service gets its turn. */
function RequestBudget({ services, settings, save }: { services: Service[]; settings: Settings; save: (patch: Partial<Settings>, message?: string) => Promise<boolean> }) {
  const plan = settings.workersPlan === 'paid' ? 'paid' : 'free';
  const budget = CHECK_BUDGET[plan];
  const rounds = planRounds(services.filter((s) => !s.paused), budget);
  const used = Math.max(...rounds.map((r) => r.reduce((n, s) => n + checkCost(s.checkType), 0)));
  const every = (settings.checkInterval || 1) * rounds.length;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-kumo-line px-4 py-3">
      <div className="grid min-w-0 gap-1">
        <span className="text-sm font-medium">
          {isFa ? `هر اجرا حداکثر ${num(used)} از ${num(budget)} درخواست` : `Up to ${used} of ${budget} requests per run`}
        </span>
        <span className="text-xs text-kumo-subtle">
          {rounds.length === 1
            ? t('All services fit in one run.')
            : isFa
              ? `سرویس‌ها در ${num(rounds.length)} نوبت چک می‌شوند تا از سقف رد نشوند؛ هر سرویس هر ${num(every)} دقیقه.`
              : `Services take turns in ${rounds.length} rounds to stay under the limit; each one is checked every ${every} minutes.`}
        </span>
      </div>
      <Select aria-label={t('Cloudflare plan')} className="w-44" value={plan}
        items={{ free: t('Workers Free plan'), paid: t('Workers Paid plan') }}
        onValueChange={(v) => void save({ workersPlan: v === 'paid' ? 'paid' : 'free' }, t('Cloudflare plan saved'))} />
    </div>
  );
}

const checkEvery = (m: number) => isFa ? (m === 1 ? 'چک هر دقیقه' : `چک هر ${num(m)} دقیقه`) : (m === 1 ? 'Check every minute' : `Check every ${m} minutes`);

export function ServicesSection({ settings, save, reload }: { settings: Settings; save: (patch: Partial<Settings>, message?: string) => Promise<boolean>; reload: () => Promise<void> }) {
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

  // Drag a row by its handle. While dragging, the list is shown as it will be after the drop.
  const [drag, setDrag] = useState<{ id: string; group: string } | null>(null);
  const [target, setTarget] = useState<{ group: string; index: number } | null>(null);

  // Rows glide to their new place when the order changes (FLIP): remember each row's offset, then animate from the old one.
  const listRef = useRef<HTMLDivElement>(null);
  const rowTops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const base = list.getBoundingClientRect().top;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, number>();
    list.querySelectorAll<HTMLElement>('tr[data-row]').forEach(el => {
      const top = el.getBoundingClientRect().top - base;
      const before = rowTops.current.get(el.dataset.row!);
      next.set(el.dataset.row!, top);
      if (!still && before !== undefined && Math.abs(before - top) > 1) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      }
    });
    rowTops.current = next;
  }, [services, drag, target]);

  const groups = new Map<string, Service[]>();
  const dragged = drag && target ? services?.find(s => s.id === drag.id) : undefined;
  for (const service of services ?? []) {
    const group = service.groupName || '';
    if (!groups.has(group)) groups.set(group, []);
    if (service !== dragged) groups.get(group)!.push(service);
  }
  if (dragged && target) groups.get(target.group)?.splice(target.index, 0, dragged);

  const tree = groupTree([...(settings.serviceGroups ?? []), ...[...groups.keys()].filter(Boolean)], settings.groupParents);
  const paths = new Map(tree.order.map(g => [g, tree.paths.get(g)!]));

  // One table per root. Each exact group owns a separate reorderable block.
  const tables = new Map<string, { group: string; rows: Service[] }[]>();
  for (const [group, rows] of groups) {
    const root = paths.get(group)?.[0] ?? '';
    if (!tables.has(root)) tables.set(root, []);
    tables.get(root)!.push({ group, rows });
  }

  const endDrag = () => { setDrag(null); setTarget(null); };
  async function drop() {
    const d = drag, to = target;
    if (!d || !to || moving) return endDrag();
    const order = (groups.get(to.group) ?? []).map(s => s.id);
    const before = (services ?? []).filter(s => (s.groupName || '') === to.group).map(s => s.id);
    if (d.group === to.group && order.join() === before.join()) return endDrag();
    // Keep the previewed order on screen while it saves.
    setServices([...groups.values()].flat().map(s => s.id === d.id ? { ...s, groupName: to.group || null } : s));
    endDrag();
    setMoving(true);
    try {
      await api('/api/admin/service-order', { method: 'PUT', json: { group: to.group, order, moved: d.group === to.group ? undefined : d.id } });
    } catch (err) {
      toast.error(t('Could not reorder services'), errorMessage(err));
    } finally {
      await load();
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

  const clearHistory = async (s: Service, scope: 'quota' | 'all') => {
    try {
      const { removed } = await api<{ removed: number }>(`/api/admin/monitoring/${s.id}/history/${scope}`, { method: 'DELETE' });
      toast.success(t('History updated'), isFa ? `${num(removed)} رکورد حذف شد.` : `${removed} records removed.`);
      load();
    } catch (err) {
      toast.error(t('Could not clear history'), errorMessage(err));
    }
  };

  const remove = async (s: Service) => {
    try {
      await api(`/api/services/${s.id}`, { method: 'DELETE' });
      toast.success(isFa ? `${s.name} حذف شد` : `Deleted ${s.name}`);
      load();
      // The server dropped its logo and flag; a later logo save must not send them back.
      void reload();
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title={t('Services')}
        description={t('HTTP, TCP, ping and heartbeat monitors.')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label={t('Check every')} className="w-44" value={String(settings.checkInterval || 1)}
              items={Object.fromEntries([1, 2, 3, 5, 10].map((m) => [String(m), checkEvery(m)]))}
              onValueChange={(v) => void save({ checkInterval: Number(v) }, t('Check interval saved'))} />
            <Button icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/export/csv')}>
              {t('Export SLA report')}
            </Button>
            <Button variant="primary" icon={<PlusIcon />} onClick={() => openDialog(null)}>
              {t('Add service')}
            </Button>
          </div>
        }
      />
      {services && services.length > 0 && <RequestBudget services={services} settings={settings} save={save} />}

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
        <div ref={listRef} className="grid min-w-0 grid-cols-1 gap-8">
          {[...tables].map(([root, blocks]) => (
            <section key={root} className="grid min-w-0 grid-cols-1 gap-3">
              <h2 className="break-words font-medium">
                {root || t('Ungrouped')} <span className="text-sm font-normal text-kumo-subtle">{num(blocks.reduce((n, b) => n + b.rows.length, 0))}</span>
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
                    <col className="w-80" />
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
                          <Table.Row key={s.id} data-row={s.id} draggable={drag?.id === s.id}
                            className={drag?.id === s.id ? 'bg-kumo-fill [&>td]:opacity-50' : ''}
                            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.id); }}
                            onDragEnd={endDrag}
                            onDragOver={(e) => {
                              if (!drag) return;
                              e.preventDefault();
                              if (s.id === drag.id) return;
                              const r = e.currentTarget.getBoundingClientRect();
                              const at = rows.filter(x => x.id !== drag.id).indexOf(s) + (e.clientY > r.top + r.height / 2 ? 1 : 0);
                              if (target?.group !== group || target.index !== at) setTarget({ group, index: at });
                            }}
                            onDrop={(e) => { e.preventDefault(); drop(); }}>
                            <Table.Cell>
                              <div className="grid min-w-0 gap-0.5">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span role="button" tabIndex={-1} aria-label={`${t('Drag to reorder')} ${s.name}`} title={t('Drag to reorder')}
                                    className={`-ms-1 grid size-7 shrink-0 place-items-center rounded-md text-kumo-subtle hover:bg-kumo-fill ${moving ? 'cursor-wait' : 'cursor-grab active:cursor-grabbing'}`}
                                    onPointerDown={() => !moving && setDrag({ id: s.id, group })}
                                    onPointerUp={() => setDrag(d => d?.id === s.id && !target ? null : d)}>
                                    <DotsSixVerticalIcon size={20} weight="bold" />
                                  </span>
                                  <Text bold truncate>{s.name}</Text>
                                </div>
                              </div>
                            </Table.Cell>
                            <Table.Cell>
                              <Text size="sm">{t(ENGINE_SHORT[s.checkType] ?? s.checkType)}</Text>
                              {s.downSince ? (
                                <Text variant="error" size="xs">{isFa ? `قطع از ${timeAgo(s.downSince)}` : `Down since ${timeAgo(s.downSince)}`}</Text>
                              ) : (s.consecutiveFails ?? 0) > 0 && (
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
                                <Tooltip content={s.paused ? t('Resume monitoring') : t('Pause monitoring')} render={<Button variant="ghost" shape="square" icon={s.paused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
                                  aria-label={`${s.paused ? t('Resume') : t('Pause')} ${s.name}`}
                                  disabled={toggling} onClick={() => toggleMonitoring(s)} />} />
                                <Tooltip content={t('Clone service')} render={<Button variant="ghost" shape="square" icon={<CopyIcon size={20} />}
                                  aria-label={`${t('Clone service')} ${s.name}`} onClick={() => openDialog(null, s)} />} />
                                <Tooltip content={t('Edit')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />}
                                  aria-label={`${t('Edit')} ${s.name}`} onClick={() => openDialog(s)} />} />
                                <ConfirmButton variant="ghost" size="base" icon={<BroomIcon size={20} />}
                                  label={t('Remove monitoring limit errors')}
                                  title={isFa ? `خطاهای محدودیت پایش ${s.name} حذف شود؟` : `Remove monitoring limit errors for ${s.name}?`}
                                  description={t('Only Globalping API rate limits and Worker subrequest limit errors will be deleted. Responses from the target are kept. This cannot be undone.')}
                                  confirmLabel={t('Remove quota errors')} onConfirm={() => clearHistory(s, 'quota')}>
                                  {t('Remove monitoring limit errors')}
                                </ConfirmButton>
                                <ConfirmButton variant="ghost" size="base" icon={<EraserIcon size={20} />}
                                  label={t('Clear all history')}
                                  title={isFa ? `کل تاریخچه ${s.name} پاک شود؟` : `Clear all history for ${s.name}?`}
                                  description={t('Permanently delete all check results and uptime statistics for this service. Monitoring settings are kept.')}
                                  confirmLabel={t('Delete all checks')} onConfirm={() => clearHistory(s, 'all')}>
                                  {t('Clear all history')}
                                </ConfirmButton>
                                <ConfirmButton
                                  variant="ghost"
                                  size="base"
                                  icon={<TrashIcon size={20} />}
                                  label={t('Delete')}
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
        appearance={settings.serviceAppearance || {}}
        saveAppearance={(next) => save({ serviceAppearance: next }, t('Logo and flag saved'))}
        open={open} service={editing} source={source} onClose={() => setOpen(false)} onSaved={load} />
    </>
  );
}
