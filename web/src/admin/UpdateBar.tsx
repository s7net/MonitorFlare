import { useCallback, useEffect, useState } from 'react';
import { Button, Loader, Text } from '@cloudflare/kumo';
import { ArrowsClockwiseIcon, CheckCircleIcon, CloudArrowDownIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage } from '../api';
import { t } from '../i18n';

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
    // The upload returns before Cloudflare serves the new code everywhere; poll until it does.
    setState({ kind: 'updating', step: 2, info });
    for (let i = 0; i < 45; i++) {
      await sleep(2000);
      const running = await api<{ build: string }>('/api/version', { cache: 'no-store' }).catch(() => null);
      if (installed && running?.build === installed) {
        setState({ kind: 'updating', step: 3, info });
        await sleep(1200);
        sessionStorage.setItem(EXPECTED, JSON.stringify({ build: installed, tries: 0 }));
        location.reload();
        return;
      }
    }
    setState({ kind: 'failed', message: 'Installed, but the new version has not started after 90 seconds. Reload the page in a minute.', info });
  }, []);

  useEffect(() => {
    // Right after an update some requests still reach servers with the old code, so the reload
    // can bring the old page back. Reload again until the page itself is the installed build.
    const expected = JSON.parse(sessionStorage.getItem(EXPECTED) || 'null') as { build: string; tries: number } | null;
    if (expected && boot.build !== expected.build && expected.tries < 10) {
      setState({ kind: 'updating', step: 3, info: { current: boot.build ?? '', builtAt: '', latest: expected.build, upToDate: false } });
      sessionStorage.setItem(EXPECTED, JSON.stringify({ ...expected, tries: expected.tries + 1 }));
      const timer = setTimeout(() => location.reload(), 2000);
      return () => clearTimeout(timer);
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
                Step {state.step} of 3: {STEPS[state.step - 1]}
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
