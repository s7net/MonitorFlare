import { boot } from '../api';
import { timeAgo } from '../components/common';
import { locale } from '../format';
import { ROLES, roleName } from './AccountsSection';
import { PasswordSection } from './SecuritySection';
import { PageHeader } from './ui';
import { t } from '../i18n';

/** Who is signed in: name, access level and since when. */
export function ProfileSection() {
  const me = boot.me!;
  const about = me.role === 'owner' ? 'Full access to every part of the panel.' : ROLES.find((r) => r.id === me.role)!.can;
  const rows = [
    { label: 'Username', value: <bdi>{me.name}</bdi> },
    { label: 'Access level', value: roleName(me.role), note: t(about) },
    { label: 'Member since', value: me.since ? new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date(me.since)) : t('Unknown'), note: me.since && timeAgo(me.since) },
  ];
  return (
    <>
      <PageHeader title={t('Profile')} description={t('The account you are signed in with.')} />
      <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
        <div className="flex items-center gap-4 border-b border-kumo-line px-5 py-6">
          <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full bg-kumo-contrast text-2xl font-medium text-kumo-inverse uppercase">{me.name[0]}</span>
          <span className="grid min-w-0 gap-0.5">
            <span className="truncate text-xl font-semibold"><bdi>{me.name}</bdi></span>
            <span className="text-sm text-kumo-subtle">{roleName(me.role)}</span>
          </span>
        </div>
        <dl className="divide-y divide-kumo-line">
          {rows.map((r) => (
            <div key={r.label} className="grid gap-1 px-5 py-4 sm:grid-cols-[10rem_1fr] sm:gap-4">
              <dt className="text-sm text-kumo-subtle">{t(r.label)}</dt>
              <dd className="grid gap-0.5"><span className="font-medium">{r.value}</span>{r.note && <span className="text-[13px] text-kumo-subtle">{r.note}</span>}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="mt-6"><PasswordSection /></div>
    </>
  );
}
