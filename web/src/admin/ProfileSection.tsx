import { useState } from 'react';
import { Popover } from '@cloudflare/kumo';
import { CaretDownIcon, SignOutIcon, UserIcon } from '@phosphor-icons/react';
import { boot, can, type Role } from '../api';
import { timeAgo } from '../components/common';
import { locale } from '../format';
import { ROLES, roleName } from './AccountsSection';
import type { SettingsProps } from './AdminApp';
import { PasswordSection, SignInSection, UsernameSection } from './SecuritySection';
import { PageHeader } from './ui';
import { t } from '../i18n';

const LEVELS: Role[] = ['viewer', 'editor', 'admin', 'owner'];

function Avatar({ className }: { className: string }) {
  return <span aria-hidden className={`grid shrink-0 place-items-center font-medium uppercase ${className}`}>{boot.me!.name[0]}</span>;
}

const ITEM = 'flex h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-kumo-default no-underline transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:outline-kumo-brand';

/** The account in the panel's top bar: who is signed in, the way to the profile, and signing out. */
export function AccountMenu({ active, onSignOut }: { active: boolean; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const me = boot.me;
  if (!me) return null;
  const close = () => setOpen(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger aria-label={`${t('Account')}: ${me.name}`}
        className={`flex h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-kumo-line bg-transparent ps-1 pe-3 text-kumo-default transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand max-sm:pe-1 ${active || open ? 'bg-kumo-fill' : ''}`}>
        <Avatar className="size-8 rounded-md bg-kumo-contrast text-sm text-kumo-inverse" />
        <bdi className="max-w-36 truncate text-sm font-medium max-sm:hidden">{me.name}</bdi>
        <CaretDownIcon size={12} aria-hidden className={`shrink-0 text-kumo-subtle transition-transform max-sm:hidden ${open ? 'rotate-180' : ''}`} />
      </Popover.Trigger>
      <Popover.Content align="end" className="w-64 p-0">
        <div className="flex items-center gap-3 border-b border-kumo-line p-4">
          <Avatar className="size-10 rounded-lg bg-kumo-contrast text-kumo-inverse" />
          <span className="grid min-w-0 gap-0.5">
            <Popover.Title className="truncate text-sm font-medium"><bdi>{me.name}</bdi></Popover.Title>
            <span className="text-[13px] text-kumo-subtle">{roleName(me.role)}</span>
          </span>
        </div>
        <div className="grid p-1.5">
          <a href="#profile" onClick={close} className={ITEM}><UserIcon size={18} className="text-kumo-subtle" />{t('Profile')}</a>
        </div>
        <div className="border-t border-kumo-line p-1.5">
          <button type="button" onClick={onSignOut} className={`${ITEM} border-0 bg-transparent hover:bg-kumo-danger/10 hover:text-kumo-danger`}><SignOutIcon size={18} className="rtl:-scale-x-100" />{t('Sign out')}</button>
        </div>
      </Popover.Content>
    </Popover>
  );
}

/** Who is signed in, and everything about signing in: only the password for accounts, the rest for the owner too. */
export function ProfileSection({ settings, reload }: SettingsProps) {
  const me = boot.me!;
  const level = LEVELS.indexOf(me.role);
  const about = me.role === 'owner' ? 'Full access to every part of the panel.' : ROLES.find((r) => r.id === me.role)!.can;
  return (
    <>
      <PageHeader title={t('Profile')} description={t('The account you are signed in with.')} />
      <div className="grid gap-7 rounded-2xl border border-white/10 bg-[#0a0a0a] p-5 text-white sm:p-7">
        <div className="flex items-center gap-4">
          <Avatar className="size-16 rounded-xl bg-white text-2xl text-[#0a0a0a]" />
          <div className="grid min-w-0 gap-1">
            <p className="truncate text-2xl font-medium"><bdi>{me.name}</bdi></p>
            <p className="text-sm text-white/60">{roleName(me.role)}</p>
          </div>
        </div>
        <dl className="grid gap-6 border-t border-white/10 pt-6 sm:grid-cols-2">
          <div className="grid content-start gap-2">
            <dt className="text-[13px] text-white/60">{t('Access level')}</dt>
            <dd className="grid gap-3">
              {/* One bar per level, filled up to this account's. */}
              <span aria-hidden className="flex max-w-56 gap-1">{LEVELS.map((r, i) => <span key={r} className={`h-1.5 flex-1 rounded-full ${i <= level ? 'bg-[#0a9c63]' : 'bg-white/10'}`} />)}</span>
              <span className="text-sm leading-6">{t(about)}</span>
            </dd>
          </div>
          <div className="grid content-start gap-2">
            <dt className="text-[13px] text-white/60">{t('Member since')}</dt>
            <dd className="grid gap-0.5">
              <span className="text-sm leading-6">{me.since ? new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(me.since)) : t('Unknown')}</span>
              {me.since && <span className="text-[13px] text-white/60">{timeAgo(me.since)}</span>}
            </dd>
          </div>
        </dl>
      </div>
      <div className="mt-6 grid gap-6">
        {can('owner') && <UsernameSection reload={reload} />}
        <PasswordSection />
        {can('owner') && <SignInSection settings={settings} reload={reload} />}
      </div>
    </>
  );
}
