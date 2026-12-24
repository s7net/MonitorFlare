import type { ReactNode } from 'react';
import { ArrowLeftIcon, MegaphoneIcon } from '@phosphor-icons/react';
import { boot } from '../api';
import { COLUMN, PublicHeader, usePublicSettings } from './StatusPage';
import { t } from '../i18n';

type Code = 403 | 404;

// The code drawn in the status page's own bars: failed checks spell the number on a wall of healthy ones.
const DIGITS: Record<string, string[]> = {
  0: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
};
const COLS = 29;
const ROWS = 11;

function Wall({ code }: { code: Code }) {
  const lines = DIGITS[0].map((_, y) => [...String(code)].map((d) => DIGITS[d][y]).join('.'));
  return (
    <div role="img" aria-label={String(code)} dir="ltr" className="grid gap-[3px] sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
      {Array.from({ length: COLS * ROWS }, (_, i) => {
        const x = i % COLS;
        const lit = lines[Math.floor(i / COLS) - 2]?.[x - 6] === '#';
        return <span key={i} className={`h-3 rounded-[2px] sm:h-6 ${lit ? 'bg-[#ff5a36]' : 'bg-[#0a9c63]'}`}
          style={lit ? undefined : { opacity: 0.1 + 0.4 * (x / (COLS - 1)) ** 2 }} />;
      })}
    </div>
  );
}

const TEXT: Record<Code, [string, string]> = {
  404: ['This page does not exist', 'The address may be mistyped, or the page was removed.'],
  403: ['You do not have access to this page', 'Your access level does not include it. The owner of the panel can change that.'],
};

export function ErrorMessage({ code, children }: { code: Code; children: ReactNode }) {
  const [title, description] = TEXT[code];
  return (
    <div className="grid grid-cols-1 gap-8 sm:gap-10">
      <div className="rounded-2xl border border-white/10 bg-[#0a0a0a] p-4 sm:p-8"><Wall code={code} /></div>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div className="grid min-w-0 gap-2">
          <h1 className="text-2xl leading-snug sm:text-3xl">{t(title)}</h1>
          <p className="text-kumo-subtle">{t(description)}</p>
        </div>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="inline-flex h-10 items-center gap-2 rounded-lg bg-kumo-contrast px-4 text-sm font-medium text-kumo-inverse no-underline transition-opacity hover:opacity-85">
      <ArrowLeftIcon size={16} className="rtl:rotate-180" />{children}
    </a>
  );
}

export function ErrorPage() {
  const settings = usePublicSettings();
  return (
    <div className="flex min-h-screen flex-col bg-kumo-base">
      <PublicHeader settings={settings} />
      <main className={`${COLUMN} grid flex-1 grid-cols-1 content-center py-8 sm:py-12`}>
        <ErrorMessage code={boot.view === 'forbidden' ? 403 : 404}>
          <BackLink href="/">{t('Back to status')}</BackLink>
          <a href="/incidents" className="inline-flex h-10 items-center gap-2 rounded-lg border border-kumo-line px-4 text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-fill/50">
            <MegaphoneIcon size={16} />{t('All announcements')}
          </a>
        </ErrorMessage>
      </main>
    </div>
  );
}
