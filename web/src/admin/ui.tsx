import { useLayoutEffect, useMemo, useRef, useState, type DependencyList, type ReactNode, type RefObject } from 'react';
import { t } from '../i18n';
import { Button, LayerCard, LayerDialog, Text, useKumoToastManager, Tooltip } from '@cloudflare/kumo';

/** Stable across renders: useKumoToastManager() returns a new object each render, which would retrigger effects. */
export function useToast() {
  const current = useKumoToastManager();
  const manager = useRef(current);
  manager.current = current;
  return useMemo(
    () => ({
      success: (title: string, description?: string) => manager.current.add({ title: t(title), description: description && t(description), variant: 'success' }),
      error: (title: string, description?: string) => manager.current.add({ title: t(title), description: description && t(description), variant: 'error' }),
      info: (title: string, description?: string) => manager.current.add({ title: t(title), description: description && t(description), variant: 'info' }),
    }),
    [],
  );
}

/**
 * `[data-row]` elements glide to their new place when the order changes (FLIP): remember each one's
 * offset, then animate from the old one. A nested row is measured inside its parent row, which moves it along.
 */
export function useGlide(listRef: RefObject<HTMLElement>, deps: DependencyList) {
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, number>();
    const rows = [...list.querySelectorAll<HTMLElement>('[data-row]')].map(el =>
      ({ el, top: el.getBoundingClientRect().top - (el.parentElement?.closest('[data-row]') ?? list).getBoundingClientRect().top }));
    for (const { el, top } of rows) {
      const before = tops.current.get(el.dataset.row!);
      next.set(el.dataset.row!, top);
      if (!still && before !== undefined && Math.abs(before - top) > 1) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2, .8, .2, 1)' });
      }
    }
    tops.current = next;
  }, deps);
}

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="grid gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="max-w-2xl text-sm text-kumo-subtle">{description}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/** A titled settings block: heading and description sit outside the card (no nested LayerCards). */
export function Section({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      <div className="grid gap-5 px-5 py-5 sm:px-6">
        <div className="grid gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description && <p className="text-sm text-kumo-subtle">{description}</p>}
        </div>
        {children}
      </div>
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-kumo-line bg-kumo-fill/30 px-5 py-3 sm:px-6">{footer}</div>}
    </section>
  );
}

/** Button that asks for confirmation in a dialog before running `onConfirm`. */
export function ConfirmButton({
  children,
  title,
  description,
  confirmLabel,
  onConfirm,
  size = 'sm',
  variant = 'secondary-destructive',
  disabled,
  icon,
  label,
}: {
  disabled?: boolean;
  /** With an icon the trigger is a square icon button; `label` names it for screen readers. */
  icon?: ReactNode;
  label?: string;
  children: ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  size?: 'xs' | 'sm' | 'base';
  variant?: 'secondary-destructive' | 'destructive' | 'secondary' | 'primary' | 'ghost';
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      {icon ? (
        <Tooltip content={label ?? title} render={<Button size={size} variant={variant} shape="square" icon={icon} aria-label={label ?? title} disabled={disabled} onClick={() => setOpen(true)} />} />
      ) : (
        <Button size={size} variant={variant} disabled={disabled} onClick={() => setOpen(true)}>
          {children}
        </Button>
      )}
      <LayerDialog.Root open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{title}</LayerDialog.Title>
          <LayerDialog.Body>
            <Text variant="secondary">{description}</Text>
          </LayerDialog.Body>
          <LayerDialog.Actions dismissLabel={t('Cancel')}>
            <LayerDialog.Action
              variant={variant === 'primary' || variant === 'secondary' ? 'primary' : 'destructive'}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                  setOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {confirmLabel}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>
    </>
  );
}

export const toInt = (value: string, fallback: number) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
