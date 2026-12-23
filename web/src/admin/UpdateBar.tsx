import { useCallback, useEffect, useState } from 'react';
import { Button, Loader, Text } from '@cloudflare/kumo';
import { ArrowsClockwiseIcon, CheckCircleIcon, CloudArrowDownIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage } from '../api';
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

export function UpdateStatus({ controller, canUpdate }: { controller: ReturnType<typeof useUpdate>; canUpdate: boolean }) {
  const { state, check, update } = controller;

  return (
    <div className="grid gap-3" role="status" aria-live="polite">
      {state.kind === 'updating' && (
        <div className="h-1 bg-kumo-fill">
          <div className="h-full bg-kumo-brand transition-[width] duration-500" style={{ width: `${(state.step / 3) * 100}%` }} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {state.kind === 'checking' && (
            <>
              <Loader size="sm" />
              <Text variant="secondary" size="sm">{t('Checking for updates…')}</Text>
            </>
          )}
          {state.kind === 'error' && (
            <>
              <WarningCircleIcon size={16} className="shrink-0 text-kumo-warning" />
              <Text variant="secondary" size="sm">Could not check for updates: {state.message}</Text>
            </>
          )}
          {state.kind === 'ready' && state.info.upToDate && (
            <>
              <CheckCircleIcon size={16} weight="fill" className="shrink-0 text-kumo-success" />
              <Text size="sm">{t('You\'re on the latest version')}</Text>
              <Text variant="secondary" size="xs"><span className="font-mono">{state.info.current}</span></Text>
            </>
          )}
          {state.kind === 'ready' && !state.info.upToDate && (
            <>
              <CloudArrowDownIcon size={16} weight="fill" className="shrink-0 text-kumo-brand" />
              <Text size="sm">{t('A new version is available')}</Text>
            </>
          )}
          {state.kind === 'updating' && (
            <>
              {state.step < 3 ? <Loader size="sm" /> : <CheckCircleIcon size={16} weight="fill" className="shrink-0 text-kumo-success" />}
              <Text size="sm">
                {isFa ? `مرحله ${num(state.step)} از ۳: ` : `Step ${state.step} of 3: `}{STEPS[state.step - 1]}
                {state.step < 3 ? '…' : ''}
              </Text>
            </>
          )}
          {state.kind === 'failed' && (
            <>
              <WarningCircleIcon size={16} weight="fill" className="shrink-0 text-kumo-danger" />
              <Text variant="error" size="sm">Update failed: {state.message}</Text>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {(state.kind === 'ready' || state.kind === 'error') && (
            <Button size="sm" variant="ghost" icon={<ArrowsClockwiseIcon />} onClick={() => check(true)}>
              {t('Check again')}
            </Button>
          )}
          {state.kind === 'ready' && !state.info.upToDate && canUpdate && (
            <Button size="sm" variant="primary" onClick={() => update(state.info)}>{t('Update now')}</Button>
          )}
          {state.kind === 'failed' && (
            <Button size="sm" onClick={() => check(true)}>{t('Try again')}</Button>
          )}
        </div>
      </div>
    </div>
  );
}
