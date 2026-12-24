import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Empty, Input, Loader, Text } from '@cloudflare/kumo';
import { PlusIcon, WrenchIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { MaintenanceWindow, Service } from '../types';
import { JalaliDateTime } from '../components/JalaliDateTime';
import { AffectedList } from '../components/Incidents';
import { RichText } from '../components/RichText';
import { Pager, formatTime, usePage } from '../components/common';
import { num, phrases } from '../format';
import { plainText } from '../../../src/shared/rich-text';
import { ServicePicker } from './IncidentsSection';
import { RichEditor } from './RichEditor';
import { ConfirmButton, FormFooter, FormHeader, FormRow, PageHeader, useToast } from './ui';
import { t, confirmDelete, isFa } from '../i18n';

// <input type="datetime-local"> works in local time without a zone; convert to and from ISO.
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocalInput = (value: string) => new Date(value).toISOString();

function windowState(w: MaintenanceWindow): 'active' | 'upcoming' | 'ended' {
  const now = Date.now();
  if (Date.parse(w.endAt) <= now) return 'ended';
  return Date.parse(w.startAt) <= now ? 'active' : 'upcoming';
}

const STATES = {
  active: { label: 'In progress', dot: 'bg-kumo-info' },
  upcoming: { label: 'Scheduled', dot: 'bg-[light-dark(#475569,#94a3b8)]' },
  ended: { label: 'Ended', dot: 'bg-kumo-line' },
};
const HOUR = 60 * 60_000;
const LENGTHS: [name: string, ms: number][] = [['30 minutes', HOUR / 2], ['1 hour', HOUR], ['2 hours', 2 * HOUR], ['6 hours', 6 * HOUR]];

/** "1 hour and 30 minutes", with whole days first. */
function lengthText(ms: number) {
  const minutes = Math.round(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  const rest = h ? phrases.hoursMinutes(h, m) : m || !days ? phrases.minutes(m) : '';
  return [days && (isFa ? `${num(days)} روز` : `${days} ${days === 1 ? 'day' : 'days'}`), rest].filter(Boolean).join(isFa ? ' و ' : ' ');
}

/** The notice as visitors will read it, under the day it starts: one cell for each hour, filled where the work is. */
function Preview({ title, message, start, end, children }: { title: string; message: string; start: number; end: number; children?: ReactNode }) {
  const valid = end > start;
  const midnight = new Date(start || Date.now()).setHours(0, 0, 0, 0);
  const active = start <= Date.now();
  return (
    <div className="grid gap-6 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white [color-scheme:dark] xl:sticky xl:top-20">
      <div aria-hidden className="grid gap-2">
        <div dir="ltr" className="flex h-14 gap-[3px]">
          {Array.from({ length: 24 }, (_, h) => {
            const on = valid && start < midnight + (h + 1) * HOUR && end > midnight + h * HOUR;
            return <span key={h} className={`flex-1 rounded-[2px] transition-colors duration-300 ${on ? 'bg-kumo-info' : 'bg-white/10'}`} />;
          })}
        </div>
        <div dir="ltr" className="flex justify-between text-xs text-white/60">{[0, 6, 12, 18, 24].map((h) => <span key={h}>{num(h)}</span>)}</div>
      </div>
      <div className="grid min-w-0 gap-3">
        <p dir="auto" className={`text-xl font-medium break-words ${title ? '' : 'text-white/40'}`}>{title || t('Database upgrade')}</p>
        <p className="flex items-center gap-2.5 text-sm font-medium"><span aria-hidden className="size-2.5 shrink-0 rounded-full bg-kumo-info" />{t(active ? 'Maintenance in progress' : 'Scheduled maintenance')}</p>
        {message ? <RichText text={message} className="max-h-80 overflow-y-auto text-sm leading-7 text-white/85" />
          : <p className="text-sm leading-7 text-white/40">{t('Your text shows here as you write.')}</p>}
        {children}
        {valid && <p className="text-xs leading-5 text-white/60">{phrases.range(formatTime(start), formatTime(end))}</p>}
      </div>
    </div>
  );
}

/** Schedules maintenance or edits it. A page of its own, laid out like the announcement form. */
function MaintenanceForm({ window: current, services, onClose, onSave }: {
  window: MaintenanceWindow | null; services: Service[]; onClose: () => void; onSave: (w: MaintenanceWindow) => Promise<void>;
}) {
  const top = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(current?.title ?? '');
  const [message, setMessage] = useState(current?.message ?? '');
  const [startAt, setStartAt] = useState(() => toLocalInput(current?.startAt ?? new Date(Date.now() + HOUR).toISOString()));
  const [endAt, setEndAt] = useState(() => toLocalInput(current?.endAt ?? new Date(Date.now() + 2 * HOUR).toISOString()));
  const [every, setEvery] = useState(!current?.serviceIds.length);
  const [serviceIds, setServiceIds] = useState<string[]>(current?.serviceIds ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { top.current?.closest('.overflow-y-auto')?.scrollTo(0, 0); }, []);

  const start = Date.parse(startAt), end = Date.parse(endAt);
  const endAfter = (from: number, ms: number) => setEndAt(toLocalInput(new Date(from + ms).toISOString()));
  // A new start moves the end with it, so the length stays as it was chosen.
  const moveStart = (value: string) => {
    const next = Date.parse(value);
    if (next && end > start) endAfter(next, end - start);
    setStartAt(value);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!(end > start)) return setError('The end must be after the start.');
    setSaving(true);
    setError('');
    try {
      await onSave({
        id: current?.id ?? '', title: title.trim(), message: message.trim(),
        startAt: fromLocalInput(startAt), endAt: fromLocalInput(endAt), serviceIds: every ? [] : serviceIds,
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  const covered = every ? [t('All services')] : serviceIds.map((id) => services.find((s) => s.id === id)?.name).filter(Boolean);

  return (
    <form ref={top} onSubmit={submit} className="grid gap-6">
      <FormHeader back={t('Back to maintenance')} title={current ? t('Edit maintenance') : t('Schedule maintenance')} disabled={saving} onClose={onClose}
        subtitle={t('During the window, checks and alerts pause for the chosen services and the status page shows a notice.')} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 divide-y divide-kumo-line rounded-xl border border-kumo-line bg-kumo-base">
          <FormRow title={t('Title and text')} hint={t('Visitors read this on the status page.')}>
            <Input label={t('Title')} required autoFocus={!current} dir="auto" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Database upgrade')} />
            <RichEditor optional label={t('Message')} initial={message} onChange={setMessage} placeholder={t('Write what you are going to do and what visitors will notice…')}
              ready={t('We are doing planned maintenance in this period. Services may be unavailable for a few minutes. Thank you for your patience.')} />
          </FormRow>
          <FormRow title={t('When')} hint={t('In your own local time.')}>
            <div className="grid items-start gap-4 2xl:grid-cols-2">
              <JalaliDateTime label={t('Starts')} required value={startAt} onChange={moveStart} />
              <JalaliDateTime label={t('Ends')} required value={endAt} onChange={setEndAt} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {LENGTHS.map(([name, ms]) => (
                <button key={name} type="button" aria-pressed={end - start === ms} disabled={!start} onClick={() => endAfter(start, ms)}
                  className="h-8 cursor-pointer rounded-lg border border-kumo-line px-3 text-[13px] transition-colors hover:bg-kumo-fill/50 focus-visible:outline-2 aria-pressed:border-kumo-contrast aria-pressed:bg-kumo-contrast aria-pressed:text-kumo-inverse">{t(name)}</button>
              ))}
              <span role="status" className={`ms-1 text-[13px] ${end > start ? 'text-kumo-subtle' : 'text-kumo-danger'}`}>
                {end > start ? <>{t('Length')}: {lengthText(end - start)}</> : t('The end must be after the start.')}</span>
            </div>
          </FormRow>
          <FormRow title={t('Services')} hint={t('Their checks and alerts pause during this time.')}>
            <div role="radiogroup" aria-label={t('Services')} className="grid gap-2 sm:grid-cols-2">
              {[true, false].map((all) => (
                <label key={String(all)} className="flex cursor-pointer items-center rounded-lg border border-kumo-line px-3 py-2.5 text-sm font-medium transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-contrast has-checked:bg-kumo-contrast has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
                  <input type="radio" name="covers" className="sr-only" checked={every === all} onChange={() => setEvery(all)} />
                  {t(all ? 'All services' : 'Only some services')}
                </label>
              ))}
            </div>
            {!every && <ServicePicker services={services} value={serviceIds} onChange={setServiceIds} />}
          </FormRow>
        </div>

        <Preview title={title.trim()} message={message.trim()} start={start} end={end}>
          {covered.length > 0 && <ul className="flex flex-wrap gap-1.5">{covered.map((name, i) => <li key={i} dir="auto" className="rounded-md bg-white/10 px-2 py-0.5 text-xs">{name}</li>)}</ul>}
        </Preview>
      </div>

      {/* An empty choice would be saved as every service. */}
      <FormFooter error={error} saving={saving} disabled={!title.trim() || !(end > start) || (!every && !serviceIds.length)} onClose={onClose}
        label={current ? t('Save changes') : t('Schedule')} />
    </form>
  );
}

export function MaintenanceSection() {
  const toast = useToast();
  const [items, setItems] = useState<MaintenanceWindow[] | null>(null);
  const paged = usePage(items ?? []);
  const [services, setServices] = useState<Service[]>([]);
  const [editing, setEditing] = useState<MaintenanceWindow | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [windows, list] = await Promise.all([api<MaintenanceWindow[]>('/api/admin/maintenance'), api<Service[]>('/api/services')]);
      setItems(windows.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt)));
      setServices(list);
    } catch (err) {
      toast.error(t('Could not load maintenance'), errorMessage(err));
      setItems((i) => i ?? []);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // The API stores the whole list, so every change sends it back in full.
  const persist = async (next: MaintenanceWindow[]) => {
    setItems(await api<MaintenanceWindow[]>('/api/admin/maintenance', { method: 'PUT', json: next }));
  };

  const save = async (w: MaintenanceWindow) => {
    const list = items ?? [];
    await persist(w.id ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w]);
    toast.success(w.id ? t('Maintenance updated') : t('Maintenance scheduled'));
  };

  const remove = async (w: MaintenanceWindow) => {
    try {
      await persist((items ?? []).filter((x) => x.id !== w.id));
      toast.success(t('Maintenance deleted'));
    } catch (err) {
      toast.error(t('Delete failed'), errorMessage(err));
    }
  };

  const openForm = (w: MaintenanceWindow | null) => {
    setEditing(w);
    setOpen(true);
  };

  const covered = (ids: string[]) => ids.length === 0 ? [{ id: '', name: t('All services') }]
    : ids.map((id) => ({ id, name: services.find((s) => s.id === id)?.name ?? t('Removed service') }));

  if (open) return <MaintenanceForm window={editing} services={services} onClose={() => setOpen(false)} onSave={save} />;

  return (
    <>
      <PageHeader
        title={t('Maintenance')}
        description={t('Planned work: pauses checks and alerts, and tells visitors in advance.')}
        action={<Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>{t('Schedule maintenance')}</Button>}
      />
      {items === null ? (
        <div className="flex justify-center py-20"><Loader /></div>
      ) : items.length === 0 ? (
        <Empty
          icon={<WrenchIcon size={48} />}
          title={t('No maintenance scheduled')}
          description={t('Scheduled windows show on the status page up to 14 days ahead.')}
          contents={<Button variant="primary" icon={<PlusIcon />} onClick={() => openForm(null)}>{t('Schedule maintenance')}</Button>}
        />
      ) : (
        <ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line">
          {paged.slice.map((w) => {
            const state = STATES[windowState(w)];
            return (
              <li key={w.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="grid min-w-0 gap-1.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <span dir="auto" className="min-w-0 truncate font-medium">{w.title}</span>
                    <span className="inline-flex items-center gap-1.5 text-xs"><span aria-hidden className={`size-2 rounded-full ${state.dot}`} />{t(state.label)}</span>
                  </div>
                  <AffectedList affected={covered(w.serviceIds)} limit={6} />
                  {w.message && <Text variant="secondary" size="sm" truncate><span dir="auto">{plainText(w.message)}</span></Text>}
                  <p className="text-xs text-kumo-subtle"><bdi>{phrases.range(formatTime(w.startAt), formatTime(w.endAt))}</bdi> · {t('Length')}: <bdi>{lengthText(Date.parse(w.endAt) - Date.parse(w.startAt))}</bdi></p>
                </div>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  <Button size="sm" variant="ghost" onClick={() => openForm(w)}>{t('Edit')}</Button>
                  <ConfirmButton title={confirmDelete(w.title)} description={t('Checks and alerts resume right away if it is in progress.')}
                    confirmLabel={t('Delete')} onConfirm={() => remove(w)}>{t('Delete')}</ConfirmButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pager page={paged.page} pages={paged.pages} onPage={paged.setPage} />
    </>
  );
}
