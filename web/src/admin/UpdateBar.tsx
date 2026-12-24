import { useCallback, useEffect, useState } from 'react';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage } from '../api';
import { timeAgo } from '../components/common';
import { isFa, t } from '../i18n';
import { num } from '../format';

interface VersionInfo {
  current: string;
  builtAt: string;
  latest: string | null;
  upToDate: boolean;
}

type State =
  | { kind: 'checking' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; info: VersionInfo }
  | { kind: 'updating'; step: 1 | 2 | 3; info: VersionInfo }
  | { kind: 'failed'; message: string; info: VersionInfo };

const STEPS = [t('Installing the new version'), t('Waiting for it to start'), t('Updated, reloading')];

const EXPECTED = 'mf-update-expected';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Cloudflare rolls new code out gradually, so for a while some requests still get the old build.
 * Fetch the page itself in the background until it comes from the new build several times in a
 * row; only then reload, once, instead of reloading the visible page over and over.
 */
async function waitForPage(build: string, maxMs = 180_000): Promise<boolean> {
  const end = Date.now() + maxMs;
  let streak = 0;
  while (Date.now() < end) {
    const html = await fetch(`${location.pathname}?build=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => r.text()).catch(() => '');
    streak = html.includes(`"build":"${build}"`) ? streak + 1 : 0;
    if (streak >= 3) return true;
    await sleep(2000);
  }
  return false;
}

// Keep an in-flight installation alive when the user switches admin sections.
export function useUpdate(active: boolean) {
  const [state, setState] = useState<State>({ kind: 'checking' });

  const check = useCallback(async (refresh = false) => {
    setState({ kind: 'checking' });
    try {
      setState({ kind: 'ready', info: await api<VersionInfo>(`/api/admin/version${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' }) });
    } catch (err) {
      setState({ kind: 'error', message: errorMessage(err) });
    }
  }, []);

  const update = useCallback(async (info: VersionInfo) => {
    setState({ kind: 'updating', step: 1, info });
    let installed: string | null;
    try {
      ({ buildId: installed } = await api<{ buildId: string | null }>('/api/admin/system-update', { method: 'POST' }));
    } catch (err) {
      setState({ kind: 'failed', message: errorMessage(err), info });
      return;
    }
    // The upload returns before Cloudflare serves the new code everywhere; wait until the page itself is new.
    setState({ kind: 'updating', step: 2, info });
    if (installed && await waitForPage(installed)) {
      setState({ kind: 'updating', step: 3, info });
      sessionStorage.setItem(EXPECTED, JSON.stringify({ build: installed, tries: 0 }));
      location.reload();
      return;
    }
    setState({ kind: 'failed', message: t('Installed, but the new version has not reached this browser yet. Reload the page in a minute.'), info });
  }, []);

  useEffect(() => {
    // Right after an update the reload can still land on the old code. Wait for the new page in
    // the background and reload once more, rather than reloading in a loop.
    const expected = JSON.parse(sessionStorage.getItem(EXPECTED) || 'null') as { build: string; tries: number } | null;
    if (expected && boot.build !== expected.build && expected.tries < 2) {
      setState({ kind: 'updating', step: 2, info: { current: boot.build ?? '', builtAt: '', latest: expected.build, upToDate: false } });
      sessionStorage.setItem(EXPECTED, JSON.stringify({ ...expected, tries: expected.tries + 1 }));
      let live = true;
      void waitForPage(expected.build).then((ok) => {
        if (!live) return;
        if (ok) location.reload();
        else { sessionStorage.removeItem(EXPECTED); void check(); }
      });
      return () => { live = false; };
    }
    sessionStorage.removeItem(EXPECTED);
  }, []);

  useEffect(() => {
    if (active && state.kind !== 'updating' && !sessionStorage.getItem(EXPECTED)) void check();
  }, [active, check]);

  return { state, check, update };
}

const CELLS = 30;

/** The running version on the panel's black wall. An update fills the cells, a third per step. */
export function UpdateStatus({ controller, canUpdate }: { controller: ReturnType<typeof useUpdate>; canUpdate: boolean }) {
  const { state, check, update } = controller;
  const info = 'info' in state ? state.info : null;
  const fresh = state.kind === 'ready' && !state.info.upToDate;
  const busy = state.kind === 'checking' || state.kind === 'updating';
  const title = state.kind === 'checking' ? t('Checking for updates…')
    : state.kind === 'error' ? t('Could not check for updates')
    : state.kind === 'failed' ? t('The update failed')
    : state.kind === 'updating' ? STEPS[state.step - 1] + (state.step < 3 ? '…' : '')
    : fresh ? t('A new version is available') : t('You\'re on the latest version');

  const cell = (i: number) => {
    if (state.kind === 'updating') return i < (state.step / 3) * CELLS ? 'bg-[#0a9c63]' : 'bg-white/15';
    if (!info) return 'bg-white/25';
    if (i < CELLS - 5) return 'bg-[#0a9c63]';
    return state.kind === 'failed' ? 'bg-[#ff4d4f]' : fresh ? 'bg-[#f0b100]' : 'bg-[#0a9c63]';
  };
  const button = 'flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

  return (
    <section className="grid gap-7 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white sm:p-7" aria-busy={busy}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div role="status" className="grid min-w-0 gap-1">
          <h2 className="text-2xl font-medium">{title}</h2>
          <p className="text-sm break-words text-white/60">
            {state.kind === 'error' || state.kind === 'failed' ? <bdi>{t(state.message)}</bdi>
              : state.kind === 'updating' ? (isFa ? `مرحله ${num(state.step)} از ۳` : `Step ${state.step} of 3`)
              : fresh ? (canUpdate ? t('Takes about a minute. Monitoring continues.') : t('Save a Cloudflare API token below to enable updates.'))
              : info?.builtAt ? `${t('Released')} ${timeAgo(info.builtAt)}` : ' '}
          </p>
        </div>
        {!busy && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${button} border border-white/20 bg-transparent text-white hover:bg-white/10`} onClick={() => check(true)}>
              <ArrowsClockwiseIcon size={16} />{state.kind === 'failed' ? t('Try again') : t('Check again')}
            </button>
            {fresh && canUpdate && <button type="button" className={`${button} border-0 bg-white text-[#0a0a0a] hover:opacity-90`} onClick={() => update(state.info)}>{t('Update now')}</button>}
          </div>
        )}
      </div>
      <div aria-hidden className={`flex h-14 gap-1 ${busy ? 'animate-pulse motion-reduce:animate-none' : ''}`}>
        {Array.from({ length: CELLS }, (_, i) => <span key={i} style={{ transitionDelay: `${i * 12}ms` }} className={`flex-1 rounded-[2px] transition-colors duration-500 ${cell(i)}`} />)}
      </div>
      <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
        {[[t('Installed version'), info?.current ?? boot.build], [t('Latest release'), info?.latest]].map(([label, build]) => (
          <div key={label} className="grid gap-0.5">
            <dt className="text-[13px] text-white/60">{label}</dt>
            <dd><bdi dir="ltr">{build?.replace('mf-build-', '') || '—'}</bdi></dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
