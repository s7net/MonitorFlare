import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Banner, Button, Input, Loader, Tooltip } from '@cloudflare/kumo';
import { PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { AREAS, PRESETS, type Access, type Area, type Level, type Role } from '../../../src/shared/access';
import { timeAgo } from '../components/common';
import { Avatar, ConfirmButton, CurrentPassword, NOT_A_LOGIN, PageHeader, Section, useToast } from './ui';
import { confirmDelete, t } from '../i18n';

interface Account { id: string; username: string; role: Role; access?: Access; avatar?: string; lastLoginAt?: string; hasPassword: boolean; linkExpiresAt?: number }
interface Data { owner: string; ownerAvatar?: string; accounts: Account[] }

export const ROLES: { id: Role; name: string; can: string }[] = [
  { id: 'viewer', name: 'Viewer', can: 'Sees services, groups, announcements and maintenance. Changes nothing.' },
  { id: 'editor', name: 'Editor', can: 'Also adds and changes services, groups, announcements and maintenance.' },
  { id: 'admin', name: 'Manager', can: 'Also changes notifications, alert templates and branding.' },
  { id: 'custom', name: 'Custom', can: 'You choose what is open in each section.' },
];
export const AREA_TEXT: Record<Area, { name: string; hint: string }> = {
  services: { name: 'Services', hint: 'Services, their history, the check interval and test checks' },
  groups: { name: 'Groups', hint: 'Names, order and parents of the groups' },
  incidents: { name: 'Announcements', hint: 'Announcements and their updates' },
  maintenance: { name: 'Maintenance', hint: 'Planned maintenance windows' },
  notifications: { name: 'Notifications', hint: 'Telegram, Slack and the other places alerts go' },
  templates: { name: 'Alert templates', hint: 'Alert texts, confirmation and reminders' },
  appearance: { name: 'Settings', hint: 'Domain, name, logo, colors and the Globalping token' },
};
export const LEVEL_NAMES = ['No access', 'View only', 'Can edit'];
export const roleName = (role: Role) => t(role === 'owner' ? 'Owner' : ROLES.find((r) => r.id === role)!.name);

/** One row per section, each with its three levels side by side. */
function AccessTable({ value, onChange }: { value: Access; onChange: (access: Access) => void }) {
  return (
    <div className="divide-y divide-kumo-line rounded-lg border border-kumo-line">
      {AREAS.map((area) => (
        <div key={area} role="radiogroup" aria-label={t(AREA_TEXT[area].name)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-3.5 py-3">
          <div className="grid min-w-44 flex-1 gap-0.5">
            <span className="text-sm font-medium">{t(AREA_TEXT[area].name)}</span>
            <span className="text-[13px] text-kumo-subtle">{t(AREA_TEXT[area].hint)}</span>
          </div>
          <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-kumo-fill p-0.5 max-sm:w-full">
            {LEVEL_NAMES.map((name, level) => (
              <label key={name} className="relative cursor-pointer rounded-md px-3 py-1.5 text-center text-[13px] whitespace-nowrap text-kumo-subtle transition-colors hover:text-kumo-default has-checked:bg-kumo-contrast has-checked:font-medium has-checked:text-kumo-inverse has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-kumo-brand">
                <input type="radio" name={`access-${area}`} className="sr-only" checked={value[area] === level} onChange={() => onChange({ ...value, [area]: level as Level })} />
                {t(name)}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function RolePicker({ role, access, onChange }: { role: Role; access: Access; onChange: (role: Role, access: Access) => void }) {
  return (
    <div className="grid gap-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t('Access level')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ROLES.map((r) => (
            <label key={r.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-kumo-line px-3.5 py-3 transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-brand has-checked:bg-kumo-fill/50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
              {/* Custom starts from the level chosen before it, so only the differences are left to set. */}
              <input type="radio" name="role" className="mt-1 accent-current" checked={role === r.id} onChange={() => onChange(r.id, PRESETS[r.id as keyof typeof PRESETS] ?? access)} />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{t(r.name)}</span>
                <span className="text-[13px] text-kumo-subtle">{t(r.can)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {role === 'custom' && <AccessTable value={access} onChange={(next) => onChange(role, next)} />}
    </div>
  );
}

type Task = { kind: 'add' } | { kind: 'role' | 'link'; account: Account };

/**
 * Adds an admin, changes a role or makes a new link. The first and last end by showing the link, once.
 * Takes the page's place and is not a dialog, because Bitwarden does not offer the password inside Kumo's dialogs.
 */
function AccountForm({ task, onClose, onChanged }: { task: Task; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const account = task.kind === 'add' ? undefined : task.account;
  const [username, setUsername] = useState(account?.username ?? '');
  const [role, setRole] = useState<Role>(account?.role ?? 'viewer');
  const saved = account?.access ?? PRESETS[(account?.role ?? 'viewer') as keyof typeof PRESETS] ?? PRESETS.viewer;
  const [access, setAccess] = useState<Access>(saved);
  const unchanged = task.kind === 'role' && role === account?.role && AREAS.every((area) => access[area] === (saved[area] ?? 0));
  const closed = task.kind !== 'link' && role === 'custom' && !AREAS.some((area) => access[area]);
  const [password, setPassword] = useState('');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The button that opened this is gone, so the keyboard and screen readers continue here.
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => { if (task.kind !== 'add' || link) heading.current?.focus(); }, [task.kind, link]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { code } = await (task.kind === 'add' ? api<{ code: string }>('/api/admin/accounts', { method: 'POST', json: { password, username, role, access } })
        : task.kind === 'link' ? api<{ code: string }>(`/api/admin/accounts/${task.account.id}/link`, { method: 'POST', json: { password } })
        : api<{ code?: string }>(`/api/admin/accounts/${task.account.id}`, { method: 'PUT', json: { password, role, access } }));
      onChanged();
      if (code) return setLink(`${location.origin}/set-password#${code}`);
      toast.success(t('Access level changed'));
      onClose();
    } catch (err) {
      setError(t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast.error(t('Could not copy. Select the link and copy it yourself.'));
    }
  }

  const linkName = t(account?.hasPassword ? 'Reset password' : 'New password link');
  const name = <bdi dir="ltr">{username.trim().toLowerCase()}</bdi>;
  const title = link ? t('Send this link') : task.kind === 'add' ? t('Add admin') : task.kind === 'link' ? linkName : t('Access level');
  return (
    <div ref={heading} tabIndex={-1} className="max-w-3xl outline-none">
      {link ? (
        <Section title={title} description={<>{t('Send it to')} <strong className="font-medium text-kumo-default">{name}</strong>. {t('They choose their own password with it.')}</>}
          footer={<>
            <Button onClick={onClose}>{t('Close')}</Button>
            <Button variant="primary" onClick={copy}>{copied ? t('Link copied') : t('Copy link')}</Button>
          </>}>
          <Input readOnly dir="ltr" aria-label={t('Password link')} value={link} onFocus={(e) => e.currentTarget.select()} />
          <Banner size="sm" description={t('It works once and for one hour. It is not shown again, so copy it now.')} />
        </Section>
      ) : (
        <form onSubmit={submit}>
          <Section title={title} description={account && name}
            footer={<>
              <Button type="button" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
              <Button type="submit" variant="primary" loading={busy} disabled={!password || !username.trim() || unchanged || closed}>
                {task.kind === 'role' ? t('Save changes') : t('Create link')}
              </Button>
            </>}>
            {error && <Banner variant="error" size="sm" description={error} />}
            {task.kind === 'add' && (
              <Input required autoFocus dir="ltr" label={t('Username')} {...NOT_A_LOGIN} autoCapitalize="none" spellCheck={false} maxLength={32} placeholder="sara"
                value={username} onChange={(e) => setUsername(e.target.value)} description={t('They choose the password themselves.')} />
            )}
            {task.kind === 'link' && account!.hasPassword && <p className="text-sm text-kumo-subtle">{t('Their current password keeps working until they choose a new one. Any earlier link stops working now.')}</p>}
            {task.kind !== 'link' && <RolePicker role={role} access={access} onChange={(r, a) => { setRole(r); setAccess(a); }} />}
            {closed && <p role="status" className="text-[13px] text-kumo-subtle">{t('Open at least one section for this account.')}</p>}
            <CurrentPassword label={t('Your current password')} value={password} onChange={setPassword} />
          </Section>
        </form>
      )}
    </div>
  );
}

function accountState(a: Account): string {
  if (a.lastLoginAt) return `${t('Last sign-in')}: ${timeAgo(a.lastLoginAt)}`;
  if (a.hasPassword) return t('Has chosen a password');
  return a.linkExpiresAt ? t('Link sent, no password yet') : t('The link expired. Make a new one.');
}

export function AccountsSection() {
  const toast = useToast();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [task, setTask] = useState<Task>();

  const load = useCallback(() => api<Data>('/api/admin/accounts').then(setData).catch((err) => setError(errorMessage(err))), []);
  useEffect(() => { void load(); }, [load]);

  async function remove(a: Account) {
    try {
      await api(`/api/admin/accounts/${a.id}`, { method: 'DELETE' });
      toast.success(t('Admin removed'));
      await load();
    } catch (err) {
      toast.error(t('Could not remove admin'), errorMessage(err));
    }
  }

  return (
    <>
      <PageHeader title={t('Admins')} description={t('Let other people into the panel, each with their own username and access level.')}
        action={!task && <Button variant="primary" icon={<PlusIcon />} disabled={!data} onClick={() => setTask({ kind: 'add' })}>{t('Add admin')}</Button>} />
      {task ? <AccountForm task={task} onClose={() => setTask(undefined)} onChanged={() => void load()} />
        : error ? <Banner variant="error" description={t(error)} /> : !data ? <div className="flex justify-center py-20"><Loader /></div> : (
        <div className="grid gap-4">
          <ul dir="ltr" className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            <li className="flex items-center gap-4 px-4 py-4 sm:px-5">
              <Avatar name={data.owner} src={data.ownerAvatar} className="size-10 bg-kumo-fill" />
              <span className="min-w-0 flex-1 truncate font-medium"><bdi>{data.owner}</bdi></span>
              <span className="text-sm">{roleName('owner')}</span>
              <span className="w-52 max-sm:hidden" />
            </li>
            {data.accounts.map((a) => (
              <li key={a.id} className="mf-row flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 sm:px-5">
                <Avatar name={a.username} src={a.avatar} className="size-10 bg-kumo-fill" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate font-medium"><bdi>{a.username}</bdi></span>
                  <span className="text-[13px] text-kumo-subtle"><bdi>{accountState(a)}</bdi></span>
                </div>
                <span className="text-sm">{roleName(a.role)}</span>
                <div className="flex gap-0.5 max-sm:w-full max-sm:ps-13 sm:w-52 sm:justify-end [&_button:hover]:text-kumo-default [&_button]:text-kumo-subtle">
                  <Button variant="ghost" aria-label={`${t(a.hasPassword ? 'Reset password' : 'New password link')}: ${a.username}`}
                    onClick={() => setTask({ kind: 'link', account: a })}>{t(a.hasPassword ? 'Reset password' : 'New password link')}</Button>
                  <Tooltip content={t('Change access level')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />}
                    aria-label={`${t('Change access level')}: ${a.username}`} onClick={() => setTask({ kind: 'role', account: a })} />} />
                  <ConfirmButton variant="ghost" size="base" icon={<TrashIcon size={20} />} label={`${t('Delete')} ${a.username}`}
                    title={confirmDelete(a.username)} confirmLabel={t('Remove admin')}
                    description={t('They are signed out at once and can no longer open the panel.')} onConfirm={() => remove(a)}>{t('Delete')}</ConfirmButton>
                </div>
              </li>
            ))}
          </ul>
          <p className="text-sm text-kumo-subtle">{t('Backup, updates, the panel address and this page always stay with the owner.')}</p>
        </div>
      )}
    </>
  );
}
