import { useCallback, useEffect, useState } from 'react';
import { Button, Loader, Text } from '@cloudflare/kumo';
import { ArrowsClockwiseIcon, CheckCircleIcon, CloudArrowDownIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';

interface VersionInfo {
  current: string;
  builtAt: string;
  latest: string | null;
  upToDate: boolean;
  canUpdate: boolean;
}

type State =
  | { kind: 'checking' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; info: VersionInfo }
  | { kind: 'updating'; step: 1 | 2 | 3; info: VersionInfo }
  | { kind: 'failed'; message: string; info: VersionInfo };

const STEPS = ['Installing the new version', 'Waiting for it to start', 'Updated, reloading'];

/** Other parts of the panel (the Updates page) start an update through this event. */
export const startUpdate = () => {
  window.dispatchEvent(new Event('mf:update'));
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function UpdateBar() {
  const [state, setState] = useState<State>({ kind: 'checking' });

  const check = useCallback(async (refresh = false) => {
    setState({ kind: 'checking' });
    try {
      setState({ kind: 'ready', info: await api<VersionInfo>(`/api/admin/version${refresh ? '?refresh=1' : ''}`) });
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
      const running = await api<{ build: string }>('/api/version').catch(() => null);
      // Wait for the exact build that was installed; a reinstall of the running build is done at once.
      // shortcut: a release without a build marker is only detected once the running build changes.
      if (running && (installed ? running.build === installed : running.build !== info.current)) {
        setState({ kind: 'updating', step: 3, info });
        await sleep(1200);
        location.reload();
        return;
      }
    }
    setState({ kind: 'failed', message: 'Installed, but the new version has not started after 90 seconds. Reload the page in a minute.', info });
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  // "Update now" on the Updates page goes through the same flow.
  useEffect(() => {
    const onUpdate = () => {
      if (state.kind === 'ready' || state.kind === 'failed') update(state.info);
    };
    window.addEventListener('mf:update', onUpdate);
    return () => window.removeEventListener('mf:update', onUpdate);
  }, [state, update]);

  return (
    <div className="sticky bottom-0 z-10 border-t border-kumo-line bg-kumo-base" role="status" aria-live="polite">
      {state.kind === 'updating' && (
        <div className="h-1 bg-kumo-fill">
          <div className="h-full bg-kumo-brand transition-[width] duration-500" style={{ width: `${(state.step / 3) * 100}%` }} />
        </div>
      )}
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 md:px-8">
        <div className="flex min-w-0 items-center gap-2">
          {state.kind === 'checking' && (
            <>
              <Loader size="sm" />
              <Text variant="secondary" size="sm">Checking for updates…</Text>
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
              <Text size="sm">You're on the latest version</Text>
              <Text variant="secondary" size="xs"><span className="font-mono">{state.info.current}</span></Text>
            </>
          )}
          {state.kind === 'ready' && !state.info.upToDate && (
            <>
              <CloudArrowDownIcon size={16} weight="fill" className="shrink-0 text-kumo-brand" />
              <Text size="sm">A new version is available</Text>
              {!state.info.canUpdate && (
                <Text variant="secondary" size="sm">
                  · add a Cloudflare token in <a href="#updates">Updates</a> to install it
                </Text>
              )}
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
              Check again
            </Button>
          )}
          {state.kind === 'ready' && !state.info.upToDate && state.info.canUpdate && (
            <Button size="sm" variant="primary" onClick={() => update(state.info)}>Update now</Button>
          )}
          {state.kind === 'failed' && (
            <Button size="sm" onClick={() => update(state.info)}>Try again</Button>
          )}
        </div>
      </div>
    </div>
  );
}
