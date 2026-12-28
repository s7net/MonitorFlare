import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Banner,
  Button,
  Checkbox,
  ClipboardText,
  Empty,
  Input,
  Loader,
  Select,
  SensitiveInput,
  Text,
  Tooltip,
} from '@cloudflare/kumo';
import { ArrowLeftIcon, BroomIcon, CopyIcon, DotsSixVerticalIcon, EraserIcon, GlobeHemisphereEastIcon, GlobeIcon, HardDrivesIcon, HeartbeatIcon, PlugsConnectedIcon, TreeStructureIcon, DownloadSimpleIcon, FlaskIcon, PauseIcon, PencilSimpleIcon, PlayIcon, PlusIcon, PulseIcon, TrashIcon } from "@phosphor-icons/react";
import { groupTree } from '../../../src/shared/groups';
import { NO_ALERTS, alertsTo } from '../../../src/shared/alert-targets';
import { CHECK_BUDGET, checkCost, planRounds } from '../../../src/shared/budget';
import { api, errorMessage, canEdit } from '../api';
import type { CheckType, Notification, Service, Settings, SslStatus } from '../types';
import { timeAgo } from '../components/common';
import { DayBars, DOT, Identity, STATUS_TEXT, UptimeWall, groupState, spoiler, type History } from '../components/StatusTools';
import { KINDS, summary as destination } from './NotificationsSection';
import { LogoPicker } from './LogoPicker';
import { ConfirmButton, FormRow, PageHeader, useGlide, toInt, useToast, NOT_A_PASSWORD } from './ui';
import type { CheckResult } from './TesterSection';
import { t, tItems, confirmDelete, isFa } from '../i18n';
import { num, percent } from '../format';

export const ENGINES: Record<CheckType, string> = {
  direct: t('HTTP(S) request'),
  tcp: t('TCP port'),
  dns: t('DNS record'),
  globalping: t('From many regions (Globalping)'),
  heartbeat: t('Incoming heartbeat (your server calls in)'),
  node: t('One of your servers'),
};
const ENGINE_SHORT: Record<CheckType, string> = { direct: 'HTTP', tcp: 'TCP', globalping: 'Globalping', heartbeat: t('Heartbeat'), dns: 'DNS', node: t('Server') };
export const METHODS = { GET: 'GET', POST: 'POST', HEAD: 'HEAD' };
/** Globalping sends no request body, so it has no POST. */
export const GLOBALPING_METHODS = { GET: 'GET', HEAD: 'HEAD' };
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

// The check types as cards, so the choice reads at a glance.
export const ENGINE_CARDS: { type: CheckType; icon: ReactNode; title: string; hint: string }[] = [
  { type: 'direct', icon: <GlobeIcon size={20} />, title: t('Website or API'), hint: t('HTTP(S) request') },
  { type: 'tcp', icon: <PlugsConnectedIcon size={20} />, title: t('Server port'), hint: t('TCP port') },
  { type: 'dns', icon: <TreeStructureIcon size={20} />, title: t('Domain'), hint: t('DNS record') },
  { type: 'globalping', icon: <GlobeHemisphereEastIcon size={20} />, title: t('Many regions'), hint: 'Globalping' },
  { type: 'heartbeat', icon: <HeartbeatIcon size={20} />, title: t('Heartbeat'), hint: t('Your server calls in') },
  { type: 'node', icon: <HardDrivesIcon size={20} />, title: t('Server'), hint: t('From the Servers section') },
];

/** Adds, edits or clones a service. Takes the page's place, so there is room for the fields and a preview. */
function ServiceForm({
  groups,
  baseUrl,
  service,
  source,
  onClose,
  onSaved,
  appearance,
  saveAppearance,
  settings,
  save,
}: {
  appearance: NonNullable<Settings['serviceAppearance']>;
  settings: Settings;
  save: SaveSettings;
  saveAppearance: (next: NonNullable<Settings['serviceAppearance']>) => Promise<boolean>;
  groups: Map<string, string[]>;
  baseUrl: string;
  service: Service | null;
  source: Service | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => service ? toForm(service) : source ? { ...toForm(source), name: source.name + ' (copy)', headers: '', showUrl: false } : EMPTY);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState('');
  // Logo and flag live in settings.serviceAppearance, keyed by service id, not on the service row.
  const look = appearance[(service ?? source)?.id ?? ''] ?? {};
  const [logo, setLogo] = useState(look.logo ?? '');
  const [country, setCountry] = useState(look.country ?? '');
  // A new service needs only a type, an address and a name; the rules start folded with working defaults.
  const [rules, setRules] = useState(Boolean(service ?? source));
  // Integrations are the admins' part of the panel; others do not see this choice and cannot change it.
  const [integrations, setIntegrations] = useState<Notification[]>([]);
  const [alertTo, setAlertTo] = useState(settings.alertTargets?.[(service ?? source)?.id ?? '']);
  useEffect(() => {
    if (canEdit('notifications')) api<Notification[]>('/api/notifications').then(setIntegrations).catch(() => {});
  }, []);
  const chosen = alertsTo(integrations, alertTo).map((n) => n.id);
  const choose = (ids: string[]) => setAlertTo(ids.length ? ids : [NO_ALERTS]);
  const top = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const isHeartbeat = form.checkType === 'heartbeat';
  const isNode = form.checkType === 'node';
  const [servers, setServers] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => { if (isNode && !servers) api<{ nodes: { id: string; name: string }[] }>('/api/admin/nodes').then((r) => setServers(r.nodes)).catch(() => setServers([])); }, [isNode, servers]);
  const isPing = form.checkType === 'globalping' && form.globalpingType === 'ping';
  const isDns = form.checkType === 'dns';
  const isGlobalping = form.checkType === 'globalping';
  const methods = isGlobalping ? GLOBALPING_METHODS : METHODS;
  const isTcp = form.checkType === 'tcp';
  const showHttp = !isTcp && !isHeartbeat && !isPing && !isDns && !isNode;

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
    method: isDns ? (form.method in DNS_RECORDS ? form.method : 'A') : form.method in methods ? form.method : 'GET',
    expectedStatus: toInt(form.expectedStatus, 200),
    timeout: toInt(form.timeout, 10000),
    maxRetries: toInt(form.maxRetries, 1),
    checkType: form.checkType,
    globalpingType: form.globalpingType,
    keyword: isTcp || (isNode && form.keyword !== 'limits') ? '' : form.keyword,
    headers: isTcp ? '' : form.headers,
    heartbeatInterval: toInt(form.heartbeatInterval, 300),
    checkRegions: form.checkRegions,
    showUrl: form.showUrl && !isNode,
    sslCheck: !isTcp && !isHeartbeat && !isNode && form.sslCheck,
    // Only once the list has loaded, so a failed load never clears the choice.
    ...(integrations.length > 0 && { alertTo: chosen.length === integrations.length ? [] : chosen.length ? chosen : [NO_ALERTS] }),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (headersInvalid || (isNode && !form.url.startsWith('node:'))) return;
    setSaving(true);
    setError('');
    try {
      const res = await api<{ service?: { id: string } }>(service ? `/api/services/${service.id}` : '/api/services', {
        method: service ? 'PUT' : 'POST',
        json: payload(),
      });
      const id = service?.id ?? res?.service?.id;
      const before = id ? appearance[id] ?? {} : {};
      const next = { logo: logo.trim(), country: country.trim().toUpperCase() };
      if (id && (next.logo !== (before.logo ?? '') || next.country !== (before.country ?? ''))) {
        const all = { ...appearance };
        if (next.logo || next.country) all[id] = next; else delete all[id];
        await saveAppearance(all);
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

  const address = form.url.trim();
  const flag = /^[A-Z]{2}$/i.test(country) && String.fromCodePoint(...Array.from(country.toUpperCase(), (c) => c.charCodeAt(0) + 127397));
  const summary = [
    showHttp && (form.method in methods ? form.method : 'GET'), showHttp && `${t('status')} ${form.expectedStatus}`,
    `${t('timeout')} ${num(toInt(form.timeout, 10000) / 1000)} ${t('seconds')}`,
    isFa ? `هشدار پس از ${num(toInt(form.maxRetries, 1))} خطا` : `alert after ${toInt(form.maxRetries, 1)} failed`,
  ].filter(Boolean);
  const title = service ? (isFa ? `ویرایش ${service.name}` : `Edit ${service.name}`) : source ? t('Clone service') : t('Add service');

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <div className="grid justify-items-start gap-4">
        <Button type="button" icon={<ArrowLeftIcon className="rtl:rotate-180" />} disabled={saving} onClick={onClose}>{t('Back to services')}</Button>
        <div className="grid gap-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-kumo-subtle">{service?.paused ? t('Monitoring remains paused.') : source
            ? t('Review the target before saving. Custom headers and public URL visibility are reset.')
            : t('A check runs right after you save.')}</p>
        </div>
      </div>

      <fieldset>
        <legend className="mb-3 text-sm font-medium">{t('What to monitor')}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {ENGINE_CARDS.map((c) => (
            <label key={c.type} className="grid cursor-pointer content-start gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 text-kumo-subtle transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
              <input type="radio" name="engine" className="sr-only" checked={form.checkType === c.type} onChange={() => { if (isNode !== (c.type === 'node')) setForm((f) => ({ ...f, url: '', keyword: '' })); set('checkType', c.type); setResult(null); }} />
              {c.icon}
              <span className="grid gap-0.5">
                <span className={`text-sm font-medium ${form.checkType === c.type ? '' : 'text-kumo-default'}`}>{c.title}</span>
                <span className="text-xs opacity-75">{c.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          <FormRow title={isNode ? t('Server') : isHeartbeat ? t('Heartbeat') : t('Address')} hint={isNode ? t('Its health comes from what the program on it reports; nothing is requested.') : isHeartbeat ? t('Your server calls an address; silence means it is down.') : t('What every check connects to.')}>
            {isNode ? (
              <>
                {servers && !servers.length ? <p className="text-sm text-kumo-subtle">{t('There is no server yet. Add one in the Servers section first.')}</p> : (
                  <Select label={t('Server')} value={form.url || null} placeholder={servers ? t('Choose a server') : t('Loading…')} items={Object.fromEntries((servers ?? []).map((n) => ['node:' + n.id, n.name]))}
                    onValueChange={(v) => { const name = servers?.find((n) => 'node:' + n.id === v)?.name ?? ''; setResult(null); setForm((f) => ({ ...f, url: String(v ?? ''), name: !f.name.trim() || servers?.some((n) => n.name === f.name) ? name : f.name })); }} />
                )}
                <Checkbox label={t('Also count it as down while CPU, memory or disk is over its limit')} checked={form.keyword === 'limits'} onCheckedChange={(v) => { setResult(null); set('keyword', v ? 'limits' : ''); }} />
              </>
            ) : isHeartbeat ? (
              <>
                <Input label={t('Expected interval (seconds)')} type="number" min={10} dir="ltr"
                  value={form.heartbeatInterval} onChange={(e) => set('heartbeatInterval', e.target.value)}
                  description={t('The service is marked down if no ping arrives within this time.')} />
                {/* contain: a long address must not widen the page. */}
                <div className="grid min-w-0 content-start gap-1.5 [contain:inline-size]">
                  <Text bold size="sm">{t('Ping URL')}</Text>
                  {heartbeatUrl ? <div dir="ltr" className="min-w-0"><ClipboardText text={heartbeatUrl} /></div>
                    : <Text variant="secondary" size="sm">{t('Shown here after you save the service.')}</Text>}
                </div>
              </>
            ) : (
              <>
                <div className={`grid items-start gap-4 ${form.checkType === 'globalping' || isDns ? 'sm:grid-cols-[minmax(0,1fr)_11rem]' : ''}`}>
                  <Input
                    description={isTcp ? t('Use a public host and an open TCP port. IPv6 example [2001:db8::1]:443') : undefined}
                    label={isTcp ? t('Host and port') : isPing || isDns ? t('Domain') : 'URL'}
                    required autoFocus={!service} dir="ltr" autoCapitalize="none" spellCheck={false} value={form.url} onChange={(e) => set('url', e.target.value)}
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
                  <Input label={t('Regions')} required={false} dir="ltr" value={form.checkRegions}
                    onChange={(e) => set('checkRegions', e.target.value)} placeholder="EU, US, DE, Asia" />
                )}
                {isGlobalping && canEdit('appearance') && <GlobalpingToken settings={settings} save={save} />}
              </>
            )}
          </FormRow>

          <FormRow title={t('Name and group')} hint={t('How visitors recognize it, and where it sits.')}>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Input label={t('Name')} required dir="auto" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={t('Payments API')} />
              <Select
                label={t('Group')}
                value={form.groupName ? 'group:' + form.groupName : 'none'}
                onValueChange={(v) => set('groupName', v?.startsWith('group:') ? v.slice(6) : '')}
                items={tItems({ none: t('No group'), ...Object.fromEntries(Array.from(groups, ([g, path]) => ['group:' + g, path.join(' / ')])) })}
                description={groups.size ? undefined : t('Create groups in Monitoring → Groups.')}
              />
            </div>
          </FormRow>

          {!isHeartbeat && !isNode && (
            <FormRow title={t('Healthy when')} hint={t('Rules a check must pass, and when to alert')}>
              {!rules ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="flex flex-wrap gap-x-2 text-sm [&>*+*]:before:me-2 [&>*+*]:before:text-kumo-subtle [&>*+*]:before:content-['·']">{summary.map((x) => <span key={String(x)}><bdi>{x}</bdi></span>)}</p>
                  <Button type="button" size="sm" onClick={() => setRules(true)}>{t('Change rules')}</Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 items-start gap-4 [&_*]:min-w-0 [&_input]:w-full 2xl:grid-cols-4">
                    {showHttp && <>
                      <Select label={t('Method')} value={form.method in methods ? form.method : 'GET'} onValueChange={(v) => set('method', (v as string) ?? 'GET')} items={tItems(methods)} />
                      <Input label={t('Expected status')} type="number" dir="ltr" value={form.expectedStatus} onChange={(e) => set('expectedStatus', e.target.value)} />
                    </>}
                    <Input label={t('Timeout (ms)')} type="number" dir="ltr" value={form.timeout} onChange={(e) => set('timeout', e.target.value)} />
                    <Input label={t('Failures before alert')} type="number" dir="ltr" min={1} max={100}
                      value={form.maxRetries} onChange={(e) => set('maxRetries', e.target.value)} />
                  </div>
                  {/* Globalping measurements are public, so headers that may hold a password are not sent there. */}
                  {showHttp && !isGlobalping && (
                    <>
                      <Input label={t('Keyword match')} required={false} dir="auto" value={form.keyword}
                        onChange={(e) => set('keyword', e.target.value)} placeholder="status: ok"
                        description={t('The check fails if the response body does not contain this text.')} />
                      <Input label={t('Custom headers (JSON)')} required={false} dir="ltr" value={form.headers}
                        onChange={(e) => set('headers', e.target.value)} placeholder='{"Authorization": "Bearer …"}'
                        error={headersInvalid ? { message: t('Not valid JSON'), match: true } : undefined} />
                    </>
                  )}
                  {!isTcp && <Checkbox
                    label={t('Alert before the SSL certificate expires (14, 7, 3 and 1 days ahead)')}
                    checked={form.sslCheck}
                    disabled={!/^https:\/\//i.test(address)}
                    onCheckedChange={(v) => set('sslCheck', Boolean(v))}
                  />}
                </>
              )}
            </FormRow>
          )}

          {integrations.length > 0 && (
            <FormRow title={t('Who gets the alerts')} hint={t('While all are selected, ones added later get the alerts too.')}>
              {integrations.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={chosen.length === integrations.length} onClick={() => choose(integrations.map((n) => n.id))}>{t('Select all')}</Button>
                  <Button type="button" size="sm" disabled={!chosen.length} onClick={() => choose([])}>{t('Deselect all')}</Button>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {integrations.map((n) => (
                  <Checkbox key={n.id} checked={chosen.includes(n.id)}
                    onCheckedChange={(v) => choose(v ? [...chosen, n.id] : chosen.filter((id) => id !== n.id))}
                    label={<span className="break-words">{KINDS[n.type]} <bdi className="text-kumo-subtle">{destination(n)}</bdi>{!n.enabled && <span className="text-kumo-subtle"> ({t('Off')})</span>}</span>} />
                ))}
              </div>
              {!chosen.length && <p role="status" className="text-sm text-kumo-danger">{t('Nobody is told when this service goes down.')}</p>}
            </FormRow>
          )}

          <FormRow title={t('On the status page')} hint={t('Optional. A logo and a flag next to the name.')}>
            <LogoPicker value={logo} onChange={setLogo} />
            <Input label={t('Country code')} required={false} dir="ltr" className="w-24" placeholder="IR" pattern="[A-Za-z]{2}" maxLength={2}
              value={country} onChange={(e) => setCountry(e.target.value.toUpperCase())} />
            {!isHeartbeat && !isNode && <Checkbox
              label={isTcp ? t('Show the host and port on the public status page') : isDns ? t('Show the domain on the public status page') : t('Show the URL on the public status page')}
              checked={form.showUrl}
              onCheckedChange={(v) => set('showUrl', Boolean(v))}
            />}
          </FormRow>
        </div>

        {/* The service as it will look, on the same black wall as the services page. A test lights its last cell. */}
        <div className="grid gap-4 xl:sticky xl:top-20">
          <div className="grid gap-6 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white">
            <div className="grid gap-1">
              <div dir="ltr" className="flex min-w-0 items-center gap-2.5">
                {logo && <img key={logo} className="size-6 shrink-0 rounded object-contain" alt="" referrerPolicy="no-referrer" src={logo} onError={(e) => { e.currentTarget.hidden = true; }} />}
                {flag && <span aria-hidden>{flag}</span>}
                <span className={`truncate text-lg font-medium ${form.name.trim() ? '' : 'text-white/40'}`}><bdi>{form.name.trim() || t('Payments API')}</bdi></span>
              </div>
              <bdi dir="ltr" className="min-h-4 truncate text-xs text-white/60">{form.showUrl && !isHeartbeat && !isNode ? address : ''}</bdi>
            </div>
            <div aria-hidden dir="ltr" className={`flex h-14 gap-[3px] ${testing ? 'animate-pulse motion-reduce:animate-none' : ''}`}>
              {Array.from({ length: 30 }, (_, i) => <span key={i} style={{ opacity: i === 29 && result ? 1 : 0.2 + 0.8 * (i / 29) ** 2 }}
                className={`flex-1 rounded-[2px] transition-colors duration-500 ${i === 29 && result ? (result.isHealthy ? 'bg-[#0a9c63]' : 'bg-[#ff4d4f]') : 'bg-white/25'}`} />)}
            </div>
            {isHeartbeat ? <p className="text-[13px] text-white/60">{t('Its first cell lights up when your server calls in.')}</p> : (
              <div className="grid gap-4">
                <div role="status" className="grid gap-1">
                  {result ? <>
                    <p className="flex items-baseline justify-between gap-3">
                      <span className="text-xl font-medium">{result.isHealthy ? t('Healthy') : t('Unhealthy')}</span>
                      <span dir="ltr" className="text-sm text-white/60">{[result.statusCode || '', result.region, `${result.responseTime} ms`].filter(Boolean).join(' · ')}</span>
                    </p>
                    {result.error && <p dir="auto" className="text-[13px] break-words text-[#ff8a8c]">{result.error}</p>}
                  </> : <p className="text-[13px] text-white/60">{t('See the answer now, before you save.')}</p>}
                </div>
                <button type="button" onClick={runTest} disabled={testing || !address || headersInvalid}
                  className="flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-white text-sm font-medium text-[#0a0a0a] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-30">
                  {testing ? <Loader size="sm" /> : <FlaskIcon size={18} />}{t('Run test check')}
                </button>
              </div>
            )}
          </div>

          {service && (
            <div className="grid gap-2 rounded-xl border border-kumo-line p-4">
              <span className="text-xs text-kumo-subtle">{t('Status badge')}</span>
              <img src={`/badge/${service.id}.svg`} alt="" className="h-5 w-fit" />
              <div className="min-w-0 [contain:inline-size]" dir="ltr">
                <div dir="ltr" className="min-w-0"><ClipboardText text={`[![${service.name}](${baseUrl}/badge/${service.id}.svg)](${baseUrl}/monitoring/${service.id})`} /></div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Always in reach, however long the form gets. */}
      <div className="sticky bottom-0 z-10 -mx-4 -mb-8 grid gap-3 border-t border-kumo-line bg-kumo-base/90 px-4 py-3 backdrop-blur-md md:-mx-8 md:-mb-10 md:px-8">
        {error && <Banner variant="error" size="sm" description={t(error)} />}
        <div className="flex justify-end gap-2">
          <Button type="button" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={headersInvalid}>{service ? t('Save changes') : t('Add service')}</Button>
        </div>
      </div>
    </form>
  );
}

type SaveSettings = (patch: Partial<Settings>, message?: string) => Promise<boolean>;

/** Not a form of its own: it also sits inside the service form. */
function GlobalpingToken({ settings, save }: { settings: Settings; save: SaveSettings }) {
  const saved = settings.globalpingTokenEnd;
  const [token, setToken] = useState('');
  const [editing, setEditing] = useState(!saved);
  const [busy, setBusy] = useState(false);
  const submit = async (value: string) => {
    setBusy(true);
    if (await save({ globalpingToken: value }, value ? t('Globalping token saved') : t('Globalping token removed'))) {
      setToken('');
      setEditing(!value);
    }
    setBusy(false);
  };
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>{t('Globalping token saved')} <bdi dir="ltr" className="text-xs text-kumo-subtle">…{saved}</bdi></span>
        <span className="flex gap-2">
          <Button type="button" size="sm" onClick={() => setEditing(true)}>{t('Replace token')}</Button>
          <Button type="button" size="sm" variant="ghost" loading={busy} onClick={() => submit('')}>{t('Remove')}</Button>
        </span>
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <div className="flex items-end gap-2">
        <div className="ltr-field min-w-0 flex-1">
          <SensitiveInput {...NOT_A_PASSWORD} label={t('Globalping token')} required={false} value={token} onChange={(e) => setToken(e.target.value)} />
        </div>
        <Button type="button" loading={busy} disabled={!token.trim()} onClick={() => submit(token.trim())}>{t('Save token')}</Button>
      </div>
      <p className="text-[13px] text-kumo-subtle">
        {t('Free. Raises the limit from 250 to 500 tests an hour; from 22 February 2027 addresses with a path need it.')}{' '}
        <a className="text-kumo-link underline" href="https://dash.globalping.io/tokens" target="_blank" rel="noreferrer">{t('Get a token')}</a>
      </p>
    </div>
  );
}

const globalpingReason = (code: string) =>
  code === '401' || code === '403' ? t('Globalping refused the request. Save a valid token.')
    : code === '429' ? t('The hourly Globalping quota is used up. Check less often or save a token.')
      : code === '422' ? t('Globalping has no probe in the chosen regions right now. Choose other regions.')
        : code === '400' ? t('Globalping did not accept the address or method of a service. Run a test check on it.')
          : t('Globalping is not answering. The next check tries again.');

/** Checks that Globalping refuses are skipped, not counted as an outage, so the panel has to say so. */
function GlobalpingNotice({ services, settings, save }: { services: Service[]; settings: Settings; save: SaveSettings }) {
  const mine = services.filter((s) => s.checkType === 'globalping' && !s.paused);
  const withPath = mine.some((s) => s.globalpingType !== 'ping' && /^(https?:\/\/)?[^/?]+(\/[^?]|\/?\?)/i.test(s.url));
  const error = mine.length > 0 && settings.globalpingError;
  if (!error && (!withPath || settings.globalpingTokenEnd)) return null;
  return (
    <div className="mb-6 grid gap-4 rounded-xl border border-kumo-line bg-kumo-base p-4 sm:p-5">
      <div className="grid gap-1">
        <h2 className="text-sm font-medium">{error ? t('Some Globalping checks are not running') : t('Globalping will soon need a token')}</h2>
        <p className="text-sm text-kumo-subtle">
          {error ? globalpingReason(error) : t('From 22 February 2027 Globalping refuses addresses with a path without a token, and those services would stop being checked.')}
        </p>
      </div>
      {canEdit('appearance') && <div className="max-w-xl"><GlobalpingToken settings={settings} save={save} /></div>}
    </div>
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
  // What agents check costs the Worker nothing.
  const [away, setAway] = useState<string[]>([]);
  useEffect(() => { api<{ services: { id: string; agent: boolean; ballots: unknown[] }[] }>('/api/admin/agents').then((r) => setAway(r.services.filter((s) => s.agent && s.ballots.length).map((s) => s.id))).catch(() => {}); }, []);
  const rounds = planRounds(services.filter((s) => !s.paused && !away.includes(s.id)), budget);
  const used = Math.max(...rounds.map((r) => r.reduce((n, s) => n + checkCost(s.checkType), 0)));
  const every = (settings.checkInterval || 1) * rounds.length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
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
      <div className="flex flex-wrap gap-2">
        <Select aria-label={t('Check every')} className="w-44" value={String(settings.checkInterval || 1)}
          items={Object.fromEntries([1, 2, 3, 5, 10].map((m) => [String(m), checkEvery(m)]))}
          onValueChange={(v) => void save({ checkInterval: Number(v) }, t('Check interval saved'))} />
        <Select aria-label={t('Cloudflare plan')} className="w-44" value={plan}
          items={{ free: t('Workers Free plan'), paid: t('Workers Paid plan') }}
          onValueChange={(v) => void save({ workersPlan: v === 'paid' ? 'paid' : 'free' }, t('Cloudflare plan saved'))} />
      </div>
    </div>
  );
}

const checkEvery = (m: number) => isFa ? (m === 1 ? 'چک هر دقیقه' : `چک هر ${num(m)} دقیقه`) : (m === 1 ? 'Check every minute' : `Check every ${m} minutes`);

function GroupTitle({ name, list }: { name: string; list: Service[] }) {
  const [label, tone] = groupState(list);
  return (
    <div className="flex items-baseline justify-between gap-3 px-1">
      <h2 className="flex min-w-0 items-baseline gap-2">
        <span className="break-words text-lg font-medium">{name}</span>
        <span className="text-sm font-normal text-kumo-subtle">{num(list.length)}</span>
      </h2>
      {tone && <span className={`shrink-0 text-sm ${tone}`}>{label}</span>}
    </div>
  );
}

/** The quiet line under a service's name: its state, check type and last check, or what is wrong with it. */
function ServiceState({ s }: { s: Service }) {
  const [label, tone] = s.paused ? ['Paused', ''] : STATUS_TEXT[s.lastStatus ?? 'pending'] ?? STATUS_TEXT.pending;
  const fails = s.consecutiveFails ?? 0, limit = s.maxRetries ?? 1;
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-kumo-subtle [&>*+*]:before:me-2 [&>*+*]:before:content-['·']">
      {s.downSince
        ? <span className="text-kumo-danger"><bdi>{isFa ? `قطع از ${timeAgo(s.downSince)}` : `Down since ${timeAgo(s.downSince)}`}</bdi></span>
        : <span className={tone}><bdi>{t(label)}</bdi></span>}
      {!s.downSince && !s.paused && fails > 0 && (
        <span className="text-kumo-danger"><bdi>
          {isFa ? `${num(fails)} خطای پیاپی${limit > 1 ? `، هشدار پس از ${num(limit)}` : ''}`
            : `${fails} failed in a row${limit > 1 ? `, alerts after ${limit}` : ''}`}
        </bdi></span>
      )}
      <span><bdi>{t(ENGINE_SHORT[s.checkType] ?? s.checkType)}</bdi></span>
      <span title={t('Last check')}><bdi>{timeAgo(s.lastCheckedAt)}</bdi></span>
    </div>
  );
}

export function ServicesSection({ settings, save, reload }: { settings: Settings; save: (patch: Partial<Settings>, message?: string) => Promise<boolean>; reload: () => Promise<void> }) {
  const toast = useToast();
  const [moving, setMoving] = useState(false);
  const [services, setServices] = useState<Service[] | null>(null);
  const [history, setHistory] = useState<History>();
  const [historyDone, setHistoryDone] = useState(false);
  const [ssl, setSsl] = useState<Record<string, SslStatus>>({});
  const [editing, setEditing] = useState<Service | null>(null);
  const [open, setOpen] = useState(false);
  // The list stays mounted behind the form, so closing it returns to the same place.
  const page = useRef<HTMLDivElement>(null);
  const scrolled = useRef(0);
  useLayoutEffect(() => { if (!open && scrolled.current) page.current?.closest('.overflow-y-auto')?.scrollTo(0, scrolled.current); }, [open]);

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
  // Clearing a history or resuming a service changes its bars too, so they follow the list.
  useEffect(() => {
    api<History>('/api/uptime?days=1').then(setHistory).catch(() => {}).finally(() => setHistoryDone(true));
  }, [services]);

  // Drag a row by its handle. While dragging, the list is shown as it will be after the drop.
  const [drag, setDrag] = useState<{ id: string; group: string } | null>(null);
  const [target, setTarget] = useState<{ group: string; index: number } | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, [services, drag, target]);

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

  const openForm = (s: Service | null, clone: Service | null = null) => {
    scrolled.current = page.current?.closest('.overflow-y-auto')?.scrollTop ?? 0;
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
      <div ref={page} hidden={open}>
      <PageHeader
        title={t('Services')}
        description={t('HTTP, TCP, ping and heartbeat monitors.')}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={<DownloadSimpleIcon />} onClick={() => (location.href = '/api/admin/export/csv')}>
              {t('Export SLA report')}
            </Button>
            <Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>
              {t('Add service')}
            </Button>
          </div>
        }
      />
      {services && <GlobalpingNotice services={services} settings={settings} save={save} />}
      {services?.length !== 0 && (
        <div className="mb-12 grid gap-5">
          <div className="h-80 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 sm:p-7"><UptimeWall /></div>
          {services && <RequestBudget services={services} settings={settings} save={save} />}
        </div>
      )}

      {services === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : services.length === 0 ? (
        <Empty
          icon={<PulseIcon size={48} />}
          title={t('No services yet')}
          description={t('Add a URL, host or heartbeat to start monitoring.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>{t('Add service')}</Button>}
        />
      ) : (
        <div ref={listRef} className="grid min-w-0 grid-cols-1 gap-10">
          {[...tables].map(([root, blocks]) => (
            /* Service names are usually English, so the list runs left to right in Persian too. */
            <section key={root} dir="ltr" className="grid min-w-0 grid-cols-1 gap-3">
              <GroupTitle name={root || t('Ungrouped')} list={blocks.flatMap((b) => b.rows)} />
              <div className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
                {blocks.map(({ group, rows }) => (
                  <div key={group} className="divide-y divide-kumo-line">
                    {group !== root && (
                      <div className="flex items-center gap-2 bg-kumo-fill/40 px-5 py-2 text-sm">
                        <span className="truncate font-medium">{paths.get(group)?.slice(1).join(' / ')}</span>
                        <span className="text-kumo-subtle">{num(rows.length)}</span>
                      </div>
                    )}
                    {rows.map((s) => (
                      <div key={s.id} data-row={s.id} draggable={drag?.id === s.id}
                        className={`mf-row grid items-center gap-x-6 gap-y-3 py-4 pe-3 ps-2 sm:ps-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_auto] ${drag?.id === s.id ? 'bg-kumo-fill opacity-50' : ''}`}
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
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span role="button" tabIndex={-1} aria-label={`${t('Drag to reorder')} ${s.name}`} title={t('Drag to reorder')}
                            className={`${canEdit('services') ? 'grid' : 'hidden'} size-7 shrink-0 place-items-center rounded-md text-kumo-subtle hover:bg-kumo-fill ${moving ? 'cursor-wait' : 'cursor-grab active:cursor-grabbing'}`}
                            onPointerDown={() => !moving && canEdit('services') && setDrag({ id: s.id, group })}
                            onPointerUp={() => setDrag(d => d?.id === s.id && !target ? null : d)}>
                            <DotsSixVerticalIcon size={20} weight="bold" />
                          </span>
                          <div className="grid min-w-0 gap-1">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span aria-hidden className={`size-2 shrink-0 rounded-full ${(!s.paused && DOT[s.lastStatus ?? 'pending']) || DOT.pending}`} />
                              <Identity service={s} settings={settings} />
                              <span className="truncate text-base font-medium">{s.name}</span>
                            </div>
                            <ServiceState s={s} />
                          </div>
                        </div>
                        <div className="flex items-center gap-4 ps-9 lg:ps-0">
                          <DayBars rows={history?.rows.filter((r) => r.service === s.id) ?? []} slots={history?.slots}
                            empty="bg-kumo-line" className={`h-8 min-w-0 flex-1 gap-[2px] [&>span]:transition-colors [&>span]:duration-500 ${historyDone ? '' : 'animate-pulse motion-reduce:animate-none'}`} />
                          <span className={`w-16 shrink-0 text-end text-sm font-medium ${spoiler(!historyDone)}`} title={t('Uptime, last 24 hours')}>{!history || history.rows.some((r) => r.service === s.id) ? percent(s.uptime ?? 0) : '—'}</span>
                        </div>
                        <div className={`${canEdit('services') ? 'flex' : 'hidden'} gap-0.5 ps-8 lg:justify-end lg:ps-0 [&_button:hover]:text-kumo-default [&_button]:text-kumo-subtle`}>
                          <Tooltip content={s.paused ? t('Resume monitoring') : t('Pause monitoring')} render={<Button variant="ghost" shape="square" icon={s.paused ? <PlayIcon size={20} /> : <PauseIcon size={20} />}
                            aria-label={`${s.paused ? t('Resume') : t('Pause')} ${s.name}`}
                            disabled={toggling} onClick={() => toggleMonitoring(s)} />} />
                          <Tooltip content={t('Clone service')} render={<Button variant="ghost" shape="square" icon={<CopyIcon size={20} />}
                            aria-label={`${t('Clone service')} ${s.name}`} onClick={() => openForm(null, s)} />} />
                          <Tooltip content={t('Edit')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />}
                            aria-label={`${t('Edit')} ${s.name}`} onClick={() => openForm(s)} />} />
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
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      </div>
      {open && <ServiceForm
        baseUrl={settings.baseUrl || location.origin}
        groups={paths}
        appearance={settings.serviceAppearance || {}}
        settings={settings} save={save}
        saveAppearance={(next) => save({ serviceAppearance: next }, t('Logo and flag saved'))}
        service={editing} source={source} onClose={() => setOpen(false)} onSaved={() => { load(); void reload(); }} />}
    </>
  );
}
