import { useState } from 'react';
import { Popover } from '@cloudflare/kumo';
import { CameraIcon, CaretDownIcon, SignOutIcon, UserIcon } from '@phosphor-icons/react';
import { api, boot, canSee, errorMessage, isOwner } from '../api';
import { timeAgo } from '../components/common';
import { locale } from '../format';
import { AREA_TEXT, LEVEL_NAMES, ROLES, roleName } from './AccountsSection';
import { AREAS, levelOf, type Role } from '../../../src/shared/access';
import type { SettingsProps } from './AdminApp';
import { PasswordSection, SignInSection, UsernameSection } from './SecuritySection';
import { Avatar, PageHeader, useToast } from './ui';
import { t } from '../i18n';

const LEVELS: Role[] = ['viewer', 'editor', 'admin', 'owner'];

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
        className={`flex h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-kumo-line bg-transparent ps-1 pe-3 text-start text-kumo-default sm:min-w-40 transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand max-sm:pe-1 ${active || open ? 'bg-kumo-fill' : ''}`}>
        <Avatar name={me.name} src={me.avatar} className="size-8 bg-kumo-contrast text-sm text-kumo-inverse" />
        {/* The level under it and a fixed smallest width keep the box in shape for a short name. */}
        <span className="grid max-w-36 min-w-0 max-sm:hidden">
          <span className="truncate text-[13px] leading-4 font-medium"><bdi>{me.name}</bdi></span>
          <span className="truncate text-[11px] leading-4 text-kumo-subtle">{roleName(me.role)}</span>
        </span>
        <CaretDownIcon size={12} aria-hidden className={`ms-auto shrink-0 text-kumo-subtle transition-transform max-sm:hidden ${open ? 'rotate-180' : ''}`} />
      </Popover.Trigger>
      <Popover.Content align="end" className="w-64 p-0">
        <div className="flex items-center gap-3 border-b border-kumo-line p-4">
          <Avatar name={me.name} src={me.avatar} className="size-10 bg-kumo-contrast text-kumo-inverse" />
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

const SIZE = 192;

/** The middle square of a picture, small enough to store. */
async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d')!;
  // JPEG has no transparency; without this a clear background turns black.
  c.fillStyle = '#fff';
  c.fillRect(0, 0, SIZE, SIZE);
  c.imageSmoothingQuality = 'high';
  c.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  picture.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** One's own picture: a click chooses a new one, and it is saved at once. */
function Picture({ onChanged }: { onChanged: () => Promise<void> }) {
  const toast = useToast();
  const me = boot.me!;
  const [busy, setBusy] = useState(false);

  async function save(file?: File) {
    setBusy(true);
    try {
      const image = file && await shrink(file).catch(() => { throw new Error('This picture cannot be used. Choose another one.'); });
      await api('/api/admin/avatar', { method: 'POST', json: { image: image ?? '' } });
      me.avatar = image;
      toast.success(image ? t('Profile picture saved') : t('Profile picture removed'));
      await onChanged();
    } catch (err) {
      toast.error(t('Could not save the picture'), t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid justify-items-center gap-2">
      <label title={t('Choose a profile picture')} className={`relative cursor-pointer rounded-full has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-white ${busy ? 'animate-pulse' : ''}`}>
        <Avatar name={me.name} src={me.avatar} className="size-20 bg-white text-3xl text-[#0a0a0a]" />
        <span aria-hidden className="absolute -end-0.5 -bottom-0.5 grid size-7 place-items-center rounded-full border-2 border-[#0a0a0a] bg-[#2b2b2b]"><CameraIcon size={14} /></span>
        <input type="file" aria-label={t('Choose a profile picture')} accept="image/*" className="sr-only" disabled={busy}
          onChange={(e) => { const file = e.target.files?.[0]; if (file) void save(file); e.target.value = ''; }} />
      </label>
      {me.avatar && <button type="button" disabled={busy} onClick={() => save()} className="cursor-pointer rounded border-0 bg-transparent px-1 text-xs text-white/60 hover:text-white focus-visible:outline-2 focus-visible:outline-white">{t('Remove picture')}</button>}
    </div>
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
          <Picture onChanged={reload} />
          <div className="grid min-w-0 gap-1">
            <p className="truncate text-2xl font-medium"><bdi>{me.name}</bdi></p>
            <p className="text-sm text-white/60">{roleName(me.role)}</p>
          </div>
        </div>
        <dl className="grid gap-6 border-t border-white/10 pt-6 sm:grid-cols-2">
          <div className="grid content-start gap-2">
            <dt className="text-[13px] text-white/60">{t('Access level')}</dt>
            <dd className="grid gap-3">
              {me.role === 'custom' ? (
                <ul className="grid gap-1.5 text-sm">
                  {AREAS.map((area) => (
                    <li key={area} className={`flex justify-between gap-4 ${canSee(area) ? '' : 'text-white/40'}`}>
                      <span>{t(AREA_TEXT[area].name)}</span><span className="text-white/60">{t(LEVEL_NAMES[levelOf(me, area)])}</span>
                    </li>
                  ))}
                </ul>
              ) : <>
                {/* One bar per level, filled up to this account's. */}
                <span aria-hidden className="flex max-w-56 gap-1">{LEVELS.map((r, i) => <span key={r} className={`h-1.5 flex-1 rounded-full ${i <= level ? 'bg-[#0a9c63]' : 'bg-white/10'}`} />)}</span>
                <span className="text-sm leading-6">{t(about)}</span>
              </>}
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
        {isOwner && <UsernameSection reload={reload} />}
        <PasswordSection />
        {isOwner && <SignInSection settings={settings} reload={reload} />}
      </div>
    </>
  );
}
