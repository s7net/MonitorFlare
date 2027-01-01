import type { ReactNode } from 'react';
import { t } from '../i18n';

// Kumo's versions of these bring its tooltip and button code, which would double what visitors download.
export const Loader = () => <span role="status" aria-label={t('Loading')} className="size-6 animate-spin rounded-full border-2 border-kumo-line border-t-current text-kumo-subtle motion-reduce:animate-none" />;

export const Notice = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-lg border border-kumo-line px-4 py-3 text-sm">{children}</p>;

export function Empty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-xl border border-kumo-line px-6 py-16 text-center">
      <span className="mb-2 text-kumo-subtle">{icon}</span>
      <h2 className="text-lg text-kumo-default">{title}</h2>
      <p className="text-sm text-kumo-subtle">{description}</p>
    </div>
  );
}
