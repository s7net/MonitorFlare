import { useRef, useState, type FormEvent } from 'react';
import { Input, Loader, Select } from '@cloudflare/kumo';
import { ArrowCounterClockwiseIcon, FlaskIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { FormRow, PageHeader, toInt } from './ui';
import { DNS_RECORDS, ENGINE_CARDS, GLOBALPING_METHODS, METHODS, PROTOCOLS } from './ServicesSection';
import { num } from '../format';
import { t, tItems } from '../i18n';

export interface CheckResult {
  isHealthy: boolean;
  status: 'healthy' | 'unhealthy';
  responseTime: number;
  statusCode: number | null;
  region?: string;
  error?: string | null;
}

const EMPTY = { engine: 'direct', protocol: 'http', url: '', method: 'GET', record: 'A', keyword: '', expected: '200', timeout: '10000', regions: '' };
type Target = typeof EMPTY;
interface Run { id: number; target: Target; result: CheckResult }

// A heartbeat waits for the server to call in, so there is nothing to try.
const ENGINES = ENGINE_CARDS.filter((c) => c.type !== 'heartbeat' && c.type !== 'node');
const CELLS = 30;
const details = (r: CheckResult) => [r.statusCode || '', r.region].filter(Boolean).join(' · ');

export function TesterSection() {
  const [form, setForm] = useState<Target>(EMPTY);
  // Newest last; kept only while the page is open.
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState(false);
  const count = useRef(0);
  const address = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Target>) => setForm((f) => ({ ...f, ...patch }));

  const isTcp = form.engine === 'tcp';
  const isDns = form.engine === 'dns';
  const isGlobalping = form.engine === 'globalping';
  const isPing = isGlobalping && form.protocol === 'ping';
  const showHttp = !isTcp && !isDns && !isPing;
  const methods = isGlobalping ? GLOBALPING_METHODS : METHODS;
  const method = form.method in methods ? form.method : 'GET';

  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    let result: CheckResult;
    try {
      result = await api<CheckResult>('/api/admin/test-check', {
        method: 'POST',
        json: {
          url: form.url.trim(), method: isDns ? form.record : method, keyword: isDns ? form.keyword.trim() : undefined,
          expectedStatus: toInt(form.expected, 200), timeout: toInt(form.timeout, 10000),
          checkType: form.engine, globalpingType: form.protocol, checkRegions: form.regions,
        },
      });
    } catch (err) {
      result = { isHealthy: false, status: 'unhealthy', responseTime: 0, statusCode: null, error: errorMessage(err) };
    }
    setRuns((all) => [...all, { id: ++count.current, target: form, result }].slice(-CELLS));
    setBusy(false);
  };

  const last = runs[runs.length - 1]?.result;
  const slowest = Math.max(1, ...runs.map((r) => r.result.responseTime));

  return (
    <form onSubmit={run} className="grid gap-6">
      <PageHeader title={t('Test a check')} description={t('Run a one-off check without saving a service.')} />

      <fieldset className="min-w-0">
        <legend className="mb-3 text-sm font-medium">{t('What to test')}</legend>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {ENGINES.map((c) => (
            <label key={c.type} className="grid cursor-pointer content-start gap-3 rounded-xl border border-kumo-line bg-kumo-base p-4 text-kumo-subtle transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
              <input type="radio" name="engine" className="sr-only" checked={form.engine === c.type} onChange={() => set({ engine: c.type })} />
              {c.icon}
              <span className="grid gap-0.5">
                <span className={`text-sm font-medium ${form.engine === c.type ? '' : 'text-kumo-default'}`}>{c.title}</span>
                <span className="text-xs opacity-75">{c.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* Every test of this visit is a bar on the wall, as tall as its answer was slow. */}
      <div className="grid gap-7 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white sm:p-7">
        <div className="grid gap-2">
          <label htmlFor="test-address" className="text-[13px] text-white/60">{isTcp ? t('Host and port') : isPing || isDns ? t('Domain') : t('Address')}</label>
          <div dir="ltr" className="flex gap-2 max-sm:flex-col">
            <input ref={address} id="test-address" name="test-address" required autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr"
              value={form.url} onChange={(e) => set({ url: e.target.value })}
              placeholder={isTcp ? 'example.com:443' : isPing || isDns ? 'example.com' : 'https://api.example.com/health'}
              className="h-12 min-w-0 flex-1 rounded-lg border border-white/15 bg-white/5 px-4 text-base text-white outline-none placeholder:text-white/35 focus:border-white/60 max-sm:flex-none" />
            <button type="submit" disabled={busy || !form.url.trim()}
              className="flex h-12 min-w-36 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-5 text-sm font-medium text-[#0a0a0a] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-30">
              {busy ? <Loader size="sm" /> : <FlaskIcon size={18} />}<span dir="auto">{t('Run check')}</span>
            </button>
          </div>
        </div>

        <div aria-hidden dir="ltr" className={`flex h-28 items-end gap-[3px] sm:gap-1 ${busy ? 'animate-pulse motion-reduce:animate-none' : ''}`}>
          {Array.from({ length: CELLS }, (_, i) => {
            const run = runs[i - (CELLS - runs.length)];
            const r = run?.result;
            // Keyed by test, so a bar keeps its color as it moves along.
            return <span key={run ? run.id : `empty-${i}`} style={{ height: r?.isHealthy ? `${Math.max(12, (r.responseTime / slowest) * 100)}%` : '100%' }}
              className={`flex-1 rounded-[2px] transition-[height,background-color] duration-500 ${!r ? 'bg-white/8' : r.isHealthy ? 'bg-[#0a9c63]' : 'bg-[#ff4d4f]'}`} />;
          })}
        </div>

        <div role="status" className="grid min-h-16 content-start gap-1.5">
          {busy ? <p className="text-sm text-white/60">{t('Checking…')}</p> : last ? <>
            <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="text-2xl font-medium">{last.isHealthy ? t('Healthy') : t('Unhealthy')}</span>
              {last.responseTime > 0 && <span dir="ltr" className="text-2xl font-medium">{num(last.responseTime)} <span className="text-sm font-normal text-white/60">ms</span></span>}
            </p>
            {details(last) && <p className="text-[13px] break-words text-white/60"><bdi dir="ltr">{details(last)}</bdi></p>}
            {last.error && <p dir="auto" className="text-[13px] break-words text-[#ff8a8c]">{t(last.error)}</p>}
          </> : <p className="text-sm text-white/60">{t('Type an address and run a check. Nothing is saved and no alert is sent.')}</p>}
        </div>
      </div>

      <div className="divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
        {isGlobalping && (
          <FormRow title={t('Many regions')} hint={t('Where the check runs from, and how.')}>
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <Select label={t('Protocol')} value={form.protocol} onValueChange={(v) => set({ protocol: v ?? 'http' })} items={tItems(PROTOCOLS)} />
              <Input label={t('Regions')} required={false} dir="ltr" value={form.regions} onChange={(e) => set({ regions: e.target.value })} placeholder="EU, US, DE, Asia" />
            </div>
          </FormRow>
        )}
        <FormRow title={t('Healthy when')} hint={t('What the answer must be for the test to pass.')}>
          <div className="grid grid-cols-2 items-start gap-4 [&_*]:min-w-0 [&_input]:w-full lg:grid-cols-3">
            {showHttp && <>
              <Select label={t('Method')} value={method} onValueChange={(v) => set({ method: v ?? 'GET' })} items={tItems(methods)} />
              <Input label={t('Expected status')} type="number" dir="ltr" value={form.expected} onChange={(e) => set({ expected: e.target.value })} />
            </>}
            {isDns && <>
              <Select label={t('Record type')} value={form.record} onValueChange={(v) => set({ record: v ?? 'A' })} items={tItems(DNS_RECORDS)} />
              <Input label={t('Expected value')} required={false} dir="ltr" value={form.keyword} onChange={(e) => set({ keyword: e.target.value })} placeholder="203.0.113.10" />
            </>}
            <Input label={t('Timeout (ms)')} type="number" dir="ltr" value={form.timeout} onChange={(e) => set({ timeout: e.target.value })} />
          </div>
        </FormRow>
        {runs.length > 0 && (
          <FormRow title={t('Tests of this visit')} hint={t('Choose one to fill the form with it again.')}>
            <ol className="-mx-3 grid gap-1">
              {[...runs].reverse().map(({ id, target, result }) => (
                <li key={id}>
                  <button type="button" onClick={() => { setForm(target); address.current?.focus(); }}
                    className="group flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-start text-sm transition-colors hover:bg-kumo-fill/50 focus-visible:outline-2">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${result.isHealthy ? 'bg-kumo-success' : 'bg-kumo-danger'}`} />
                    <span className="sr-only">{result.isHealthy ? t('Healthy') : t('Unhealthy')}</span>
                    <span dir="ltr" className="min-w-0 flex-1 truncate text-left">{target.url}</span>
                    <span dir="ltr" className="shrink-0 text-xs text-kumo-subtle">{[result.statusCode || '', result.responseTime ? `${num(result.responseTime)} ms` : ''].filter(Boolean).join(' · ')}</span>
                    <ArrowCounterClockwiseIcon size={16} className="shrink-0 text-kumo-subtle group-hover:text-kumo-default" />
                  </button>
                </li>
              ))}
            </ol>
          </FormRow>
        )}
      </div>
    </form>
  );
}
