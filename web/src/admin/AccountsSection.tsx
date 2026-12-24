import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, ClipboardText, Input, LayerDialog, Loader, SensitiveInput, Tooltip } from '@cloudflare/kumo';
import { GithubLogoIcon, GoogleLogoIcon, KeyIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { api, errorMessage, type Role } from '../api';
import { timeAgo } from '../components/common';
import { ConfirmButton, PageHeader, useToast } from './ui';
import { confirmDelete, t } from '../i18n';

type Provider = 'github' | 'google';
interface Account { id: string; provider: Provider; login: string; role: Role; name?: string; lastLoginAt?: string }
interface Data { owner: string; accounts: Account[]; clients: Record<Provider, string> }

export const PROVIDER = {
  github: { name: 'GitHub', Icon: GithubLogoIcon, console: 'https://github.com/settings/applications/new' },
  google: { name: 'Google', Icon: GoogleLogoIcon, console: 'https://console.cloud.google.com/apis/credentials' },
};

const ROLES: { id: Role; name: string; can: string }[] = [
  { id: 'viewer', name: 'Viewer', can: 'Sees services, groups, announcements and maintenance. Changes nothing.' },
  { id: 'editor', name: 'Editor', can: 'Also adds and changes services, groups, announcements and maintenance.' },
  { id: 'admin', name: 'Manager', can: 'Also changes notifications, alert templates and branding.' },
];
export const roleName = (role: Role) => t(role === 'owner' ? 'Owner' : ROLES.find((r) => r.id === role)!.name);

/** A card that acts as one option of a radio group; arrow keys work as in any radio group. */
function Choice({ name, checked, onSelect, children }: { name: string; checked: boolean; onSelect: () => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-kumo-line px-3.5 py-3 transition-colors hover:bg-kumo-fill/50 has-checked:border-kumo-brand has-checked:bg-kumo-fill/50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand">
      <input type="radio" name={name} className="mt-1 accent-current" checked={checked} onChange={onSelect} />
      {children}
    </label>
  );
}

function AccountDialog({ account, clients, onClose, onSaved }: { account?: Account; clients: Data['clients']; onClose: () => void; onSaved: () => void }) {
  const [provider, setProvider] = useState<Provider>(account?.provider ?? (clients.google && !clients.github ? 'google' : 'github'));
  const [login, setLogin] = useState(account?.login ?? '');
  const [role, setRole] = useState<Role>(account?.role ?? 'viewer');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (account) await api(`/api/admin/accounts/${account.id}`, { method: 'PUT', json: { password, role } });
      else await api('/api/admin/accounts', { method: 'POST', json: { password, provider, login, role } });
      onSaved();
    } catch (err) {
      setError(t(errorMessage(err)));
      setBusy(false);
    }
  }

  return (
    <LayerDialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <LayerDialog.Content>
        <LayerDialog.Title>{account ? <>{t('Access level')}: <bdi>{account.name || account.login}</bdi></> : t('Add admin')}</LayerDialog.Title>
        <LayerDialog.Body>
          <form id="account-form" onSubmit={submit} className="grid gap-6">
            {error && <Banner variant="error" size="sm" description={error} />}
            {!account && (
              <div className="grid gap-4">
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm font-medium">{t('Signs in with')}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(PROVIDER) as Provider[]).map((p) => {
                      const { name, Icon } = PROVIDER[p];
                      return (
                        <Choice key={p} name="provider" checked={provider === p} onSelect={() => setProvider(p)}>
                          <span className="flex items-center gap-2 text-sm font-medium"><Icon size={20} />{name}</span>
                        </Choice>
                      );
                    })}
                  </div>
                  {!clients[provider] && <p className="text-sm text-kumo-subtle">{t('This sign-in is not set up yet. Set it up at the bottom of this page so they can sign in.')}</p>}
                </fieldset>
                <Input required autoFocus dir="ltr" label={provider === 'github' ? t('GitHub username') : t('Google email address')}
                  type={provider === 'google' ? 'email' : 'text'} placeholder={provider === 'github' ? 'octocat' : 'name@example.com'}
                  autoComplete="off" value={login} onChange={(e) => setLogin(e.target.value)} />
              </div>
            )}
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('Access level')}</legend>
              <div className="grid gap-2">
                {ROLES.map((r) => (
                  <Choice key={r.id} name="role" checked={role === r.id} onSelect={() => setRole(r.id)}>
                    <span className="grid gap-0.5">
                      <span className="text-sm font-medium">{t(r.name)}</span>
                      <span className="text-[13px] text-kumo-subtle">{t(r.can)}</span>
                    </span>
                  </Choice>
                ))}
              </div>
            </fieldset>
            <SensitiveInput required label={t('Your current password')} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="account-form" loading={busy} disabled={!password || !login.trim() || (account && role === account.role)}>
            {account ? t('Save changes') : t('Add admin')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

function ProviderForm({ provider, saved, onSaved }: { provider: Provider; saved: string; onSaved: () => void }) {
  const toast = useToast();
  const { name, Icon, console: link } = PROVIDER[provider];
  const [clientId, setClientId] = useState(saved);
  const [clientSecret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);

  async function store(id: string) {
    setBusy(true);
    try {
      await api(`/api/admin/oauth/${provider}`, { method: 'PUT', json: { clientId: id, clientSecret } });
      setSecret('');
      setClientId(id);
      toast.success(id ? t('Sign-in settings saved') : t('Sign-in turned off'));
      onSaved();
    } catch (err) {
      toast.error(t('Could not save sign-in settings'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void store(clientId.trim()); }} className="grid content-start gap-4 rounded-xl border border-kumo-line bg-kumo-base p-5">
      <div className="flex items-center gap-2.5">
        <Icon size={22} />
        <h3 className="font-semibold">{name}</h3>
        <span className={`ms-auto text-sm ${saved ? 'text-kumo-success' : 'text-kumo-subtle'}`}>{saved ? t('On') : t('Off')}</span>
      </div>
      <div className="grid gap-1.5 text-sm">
        <span className="font-medium">{t('Callback URL')}</span>
        <div dir="ltr" className="min-w-0"><ClipboardText text={`${location.origin}/api/auth/oauth/${provider}/callback`} /></div>
        <span className="text-kumo-subtle">
          <a href={link} target="_blank" rel="noreferrer" className="text-kumo-default underline underline-offset-4">{provider === 'github' ? t('Create an OAuth app on GitHub') : t('Create an OAuth client on Google')}</a>
          {' '}{t('and enter this address there.')}
        </span>
      </div>
      <Input label={t('Client ID')} dir="ltr" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
      <SensitiveInput label={t('Client secret')} autoComplete="off" value={clientSecret} onChange={(e) => setSecret(e.target.value)}
        description={saved ? t('Saved. Leave empty to keep it.') : undefined} />
      <div className="flex justify-end gap-2">
        {saved && <Button type="button" disabled={busy} onClick={() => void store('')}>{t('Turn off')}</Button>}
        <Button type="submit" variant="primary" loading={busy} disabled={!clientId.trim() || (!clientSecret && clientId.trim() === saved) || (!clientSecret && !saved)}>{t('Save')}</Button>
      </div>
    </form>
  );
}

export function AccountsSection() {
  const toast = useToast();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'add' | Account>();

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
      <PageHeader title={t('Admins')} description={t('Let other people into the panel with their GitHub or Google account, each with their own access level.')}
        action={<Button variant="primary" icon={<PlusIcon />} disabled={!data} onClick={() => setDialog('add')}>{t('Add admin')}</Button>} />
      {error ? <Banner variant="error" description={t(error)} /> : !data ? <div className="flex justify-center py-20"><Loader /></div> : (
        <div className="grid gap-10">
          <ul dir="ltr" className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
            <li className="flex items-center gap-4 px-4 py-4 sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-kumo-fill"><KeyIcon size={20} /></span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate font-medium"><bdi>{data.owner}</bdi></span>
                <span className="text-[13px] text-kumo-subtle"><bdi>{t('Signs in with the password')}</bdi></span>
              </div>
              <span className="text-sm">{roleName('owner')}</span>
              <span className="w-[4.625rem] max-sm:hidden" />
            </li>
            {data.accounts.map((a) => {
              const { name, Icon } = PROVIDER[a.provider];
              return (
                <li key={a.id} className="mf-row flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 sm:px-5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-kumo-fill" title={name}><Icon size={20} /></span>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate font-medium"><bdi>{a.name || a.login}</bdi></span>
                    <span className="truncate text-[13px] text-kumo-subtle">
                      {a.name && a.name !== a.login && <><bdi>{a.login}</bdi> · </>}
                      <bdi>{a.lastLoginAt ? `${t('Last sign-in')}: ${timeAgo(a.lastLoginAt)}` : t('Has not signed in yet')}</bdi>
                    </span>
                  </div>
                  <span className="text-sm">{roleName(a.role)}</span>
                  <div className="flex gap-0.5 [&_button:hover]:text-kumo-default [&_button]:text-kumo-subtle">
                    <Tooltip content={t('Change access level')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />}
                      aria-label={`${t('Change access level')}: ${a.login}`} onClick={() => setDialog(a)} />} />
                    <ConfirmButton variant="ghost" size="base" icon={<TrashIcon size={20} />} label={`${t('Delete')} ${a.login}`}
                      title={confirmDelete(a.name || a.login)} confirmLabel={t('Remove admin')}
                      description={t('They are signed out at once and can no longer open the panel.')} onConfirm={() => remove(a)}>{t('Delete')}</ConfirmButton>
                  </div>
                </li>
              );
            })}
          </ul>

          <section className="grid gap-4">
            <div className="grid gap-1">
              <h2 className="text-base font-semibold">{t('Sign-in with GitHub and Google')}</h2>
              <p className="text-sm text-kumo-subtle">{t('Only people in the list above can sign in. Backup, updates, security and this page always stay with the owner.')}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {(Object.keys(PROVIDER) as Provider[]).map((p) => <ProviderForm key={p} provider={p} saved={data.clients[p]} onSaved={load} />)}
            </div>
          </section>
        </div>
      )}
      {dialog && data && (
        <AccountDialog account={dialog === 'add' ? undefined : dialog} clients={data.clients} onClose={() => setDialog(undefined)}
          onSaved={() => { setDialog(undefined); toast.success(dialog === 'add' ? t('Admin added') : t('Access level changed')); void load(); }} />
      )}
    </>
  );
}
