import { useLayoutEffect, useMemo, useRef, useState, type DependencyList, type ReactNode, type RefObject } from 'react';
import { ArrowRightIcon } from '@phosphor-icons/react';
import { t } from '../i18n';
import { boot } from '../api';
import { Banner, Input, Button, LayerCard, LayerDialog, Text, useKumoToastManager, Tooltip } from '@cloudflare/kumo';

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

/** One line of a form inside a card: what it is about on one side, its fields on the other. */
export function FormRow({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-x-8 gap-y-4 px-5 py-6 sm:px-6 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <div className="grid content-start gap-1">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint && <p className="text-[13px] text-kumo-subtle">{hint}</p>}
      </div>
      <div className="grid min-w-0 content-start gap-4">{children}</div>
    </div>
  );
}

/** Someone's picture, or the first letter of their name. `className` sets the size and the letter's colors. */
export function Avatar({ name, src, className }: { name: string; src?: string; className: string }) {
  // Without the letter's background, which shows as a thin line around a round picture.
  return src ? <img src={src} alt="" style={{ background: 'none' }} className={`shrink-0 rounded-full object-cover ${className}`} />
    : <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-medium uppercase ${className}`}>{name[0]}</span>;
}

/** The top of a form that takes the page's place. */
export function FormHeader({ back, title, subtitle, disabled, onClose }: { back: string; title: string; subtitle?: string; disabled: boolean; onClose: () => void }) {
  return (
    <div className="grid justify-items-start gap-4">
      <Button type="button" icon={<ArrowRightIcon className="ltr:-scale-x-100" />} disabled={disabled} onClick={onClose}>{back}</Button>
      <div className="grid min-w-0 gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p dir="auto" className="text-sm break-words text-kumo-subtle">{subtitle}</p>}
      </div>
    </div>
  );
}

/** Its buttons, always in reach however long the form gets. */
export function FormFooter({ error, saving, disabled, label, extra, onClose }: { error: string; saving: boolean; disabled?: boolean; label: string; extra?: ReactNode; onClose: () => void }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 -mb-8 grid gap-3 border-t border-kumo-line bg-kumo-base/90 px-4 py-3 backdrop-blur-md md:-mx-8 md:-mb-10 md:px-8">
      {error && <Banner variant="error" size="sm" description={t(error)} />}
      <div className="flex flex-wrap justify-end gap-2">
        {extra}
        <Button type="button" disabled={saving} onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" variant="primary" loading={saving} disabled={disabled}>{label}</Button>
      </div>
    </div>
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

/**
 * For fields next to a password that are not the signed-in person's: password managers would put their username there.
 * Bitwarden ignores its own attribute unless the person turned that on, but never fills a search field.
 */
export const NOT_A_LOGIN = { type: 'search', autoComplete: 'off', 'data-bwignore': 'true', 'data-1p-ignore': 'true', 'data-lpignore': 'true' };

/** For tokens and keys: without this a password manager puts the panel's own password in them. */
export const NOT_A_PASSWORD = { autoComplete: 'new-password', 'data-bwignore': 'true', 'data-1p-ignore': 'true', 'data-lpignore': 'true' };

/**
 * The signed-in person's own password. A plain password field on purpose: Kumo's SensitiveInput turns into a text field
 * and then a read-only one, which password managers cannot fill. The hidden username tells them which login to offer.
 * Keep it out of dialogs: Bitwarden did not offer the password there.
 */
export function CurrentPassword({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <input type="text" name="username" autoComplete="username" readOnly value={boot.me?.name ?? ''} tabIndex={-1} aria-hidden="true" className="sr-only" />
      <Input required type="password" name="password" dir="ltr" autoComplete="current-password" label={label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
