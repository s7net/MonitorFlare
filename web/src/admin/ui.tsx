import { useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { Button, LayerCard, LayerDialog, Text, useKumoToastManager } from '@cloudflare/kumo';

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

export function PageHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="grid gap-1.5">
        <Text variant="heading" size="lg" as="h1">{title}</Text>
        {description && <Text variant="secondary">{description}</Text>}
      </div>
      {action}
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
    <section className="grid gap-3">
      <div className="grid gap-1">
        <Text variant="heading" as="h2">{title}</Text>
        {description && <Text variant="secondary">{description}</Text>}
      </div>
      <LayerCard>
        <LayerCard.Primary className="grid gap-4 px-5 py-4">{children}</LayerCard.Primary>
        {footer && <LayerCard.Secondary className="flex justify-end gap-2 px-5 py-3">{footer}</LayerCard.Secondary>}
      </LayerCard>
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
  variant?: 'secondary-destructive' | 'destructive' | 'secondary' | 'primary';
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      {icon ? (
        <Button size={size} variant={variant} shape="square" icon={icon} aria-label={label ?? title} title={label ?? title} disabled={disabled} onClick={() => setOpen(true)} />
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
