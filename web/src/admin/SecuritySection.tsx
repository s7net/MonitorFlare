import { useState, type FormEvent } from 'react';
import { renderSVG } from 'uqr';
import { Badge, Banner, Button, ClipboardText, Input, LayerDialog, Switch, Text } from '@cloudflare/kumo';
import { ShieldCheckIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage, setAuthCookie } from '../api';
import { Passkeys } from './Passkeys';
import type { SettingsProps } from './AdminApp';
import { CurrentPassword, NOT_A_LOGIN, Section, useToast } from './ui';
import { CodeInput } from '../components/CodeInput';
import { NewPassword } from '../components/NewPassword';
import { t } from '../i18n';

interface Setup {
  secret: string;
  otpAuthUrl: string;
}

export function UsernameSection({ reload }: { reload: () => Promise<void> }) {
  const toast = useToast();
  const [username, setUsername] = useState(boot.me?.name ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ username: string }>('/api/admin/username', { method: 'POST', json: { username, password } });
      if (boot.me) boot.me.name = res.username;
      setUsername(res.username);
      setPassword('');
      toast.success(t('Username changed'), t('Use the new one the next time you sign in.'));
      await reload();
    } catch (err) {
      setError(t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Section title={t('Username')} description={t('The name you sign in with as the owner.')}
        footer={<Button type="submit" variant="primary" loading={busy} disabled={!password || !username.trim() || username.trim().toLowerCase() === boot.me?.name}>{t('Change username')}</Button>}>
        {error && <Banner variant="error" size="sm" description={error} />}
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Input required dir="ltr" label={t('New username')} {...NOT_A_LOGIN} autoCapitalize="none" spellCheck={false} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} />
          <CurrentPassword label={t('Current password')} value={password} onChange={setPassword} />
        </div>
      </Section>
    </form>
  );
}

/** Where the panel opens; on the settings page. */
export function PanelPathSection({ settings, save }: Pick<SettingsProps, 'settings' | 'save'>) {
  const saved = boot.adminPath.slice(1);
  const [path, setPath] = useState(saved);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ path: string }>('/api/admin/panel-path', { method: 'POST', json: { path, password } });
      location.replace(`${res.path}#appearance`);
    } catch (err) {
      setError(t(errorMessage(err)));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Section title={t('Panel address')} description={t('Where this panel opens. The old address stops working at once, so save the new one.')}
        footer={<Button type="submit" variant="primary" loading={busy} disabled={!password || !path || path === saved}>{t('Change address')}</Button>}>
        {error && <Banner variant="error" size="sm" description={error} />}
        <div className="grid items-start gap-4 md:grid-cols-2">
          <div className="grid gap-2">
            <label htmlFor="panel-path" className="text-sm font-medium">{t('New address')}</label>
            <div dir="ltr" className="flex h-9 overflow-hidden rounded-lg border border-kumo-line bg-kumo-control focus-within:outline-2 focus-within:outline-kumo-focus">
              <span className="flex max-w-[55%] items-center border-e border-kumo-line bg-kumo-fill px-3 text-sm text-kumo-subtle select-none"><span className="truncate">{location.host}/</span></span>
              <input id="panel-path" required {...NOT_A_LOGIN} autoCapitalize="none" spellCheck={false} maxLength={40} aria-describedby="panel-path-help"
                className="min-w-0 flex-1 border-0 bg-transparent px-3 text-sm text-kumo-default outline-none" value={path} onChange={(e) => setPath(e.target.value.trimStart().replace(/^\/+/, '').toLowerCase())} />
            </div>
            <p id="panel-path-help" className="text-sm text-kumo-subtle">{t('Use 4 to 40 English letters, digits, - or _.')}</p>
          </div>
          <CurrentPassword label={t('Current password')} value={password} onChange={setPassword} />
        </div>
        <div className="grid gap-1.5 border-t border-kumo-line pt-5">
          <Switch label={t('Sign-in button on the status page')} checked={Boolean(settings.showLogin)} onCheckedChange={(v) => void save({ showLogin: Boolean(v) })} />
          <p className="text-sm text-kumo-subtle">{t('Every visitor can then find this address. Whoever is signed in always sees a button to the dashboard, even when this is off.')}</p>
        </div>
      </Section>
    </form>
  );
}

/** One's own password; the profile page shows it to every account. */
export function PasswordSection() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  // A new key empties the new password fields after saving.
  const [saved, setSaved] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!next) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ token: string }>('/api/admin/password', { method: 'POST', json: { currentPassword: current, newPassword: next } });
      setAuthCookie(res.token);
      setCurrent('');
      setNext('');
      setSaved((n) => n + 1);
      toast.success(t('Password changed'), t('Other signed-in sessions were signed out.'));
    } catch (err) {
      setError(t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-kumo-line bg-kumo-base px-5 py-8 sm:py-10">
      <div className="mx-auto grid max-w-sm gap-6">
        <div className="grid gap-1 text-center">
          <h2 className="text-lg font-semibold">{t('Change password')}</h2>
          <p className="text-sm text-kumo-subtle">{t('Changing it signs out every other session.')}</p>
        </div>
        {error && <Banner variant="error" size="sm" description={error} />}
        <CurrentPassword label={t('Current password')} value={current} onChange={setCurrent} />
        <NewPassword key={saved} username={boot.me?.name ?? ''} onChange={setNext} />
        <Button type="submit" variant="primary" className="w-full justify-center" loading={busy} disabled={!current || !next}>
          {t('Change password')}
        </Button>
      </div>
    </form>
  );
}

/** The owner's passkeys and authenticator app; on the profile page. */
export function SignInSection({ settings, reload }: Pick<SettingsProps, 'settings' | 'reload'>) {
  const toast = useToast();
  const enabled = Boolean(settings.totpEnabled);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [disableOpen, setDisableOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const startSetup = async () => {
    setBusy(true);
    try {
      setSetup(await api<Setup>('/api/admin/2fa/setup'));
      setCode('');
      setError('');
    } catch (err) {
      toast.error(t('Could not start setup'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submit = (path: string, body: object, done: string, close: () => void) => async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(path, { method: 'POST', json: body });
      toast.success(done);
      close();
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Passkeys totp={enabled} />
      <Section
        title={t('Authenticator app')}
        description={t('Asks for a code from an app such as Google Authenticator when you sign in with your password. Passkeys do not need it.')}
        footer={
          enabled ? (
            <Button variant="secondary-destructive" onClick={() => { setCode(''); setError(''); setDisableOpen(true); }}>
              {t('Turn off authenticator')}
            </Button>
          ) : (
            <Button variant="primary" icon={<ShieldCheckIcon />} loading={busy && !setup} onClick={startSetup}>
              {t('Set up authenticator')}
            </Button>
          )
        }
      >
        <div className="flex items-center gap-2">
          <Text>{t('Status')}</Text>
          {enabled ? <Badge variant="success" appearance="dot">{t('On')}</Badge> : <Badge variant="warning" appearance="dot">{t('Off')}</Badge>}
        </div>
      </Section>

      <LayerDialog.Root open={!!setup} onOpenChange={(o) => !o && !busy && setSetup(null)}>
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t('Set up authenticator')}</LayerDialog.Title>
          <LayerDialog.Description>{t('Scan the code with your authenticator app, then enter the code it shows.')}</LayerDialog.Description>
          <LayerDialog.Body>
            <form
              id="totp-enable"
              className="grid gap-4"
              onSubmit={submit('/api/admin/2fa/enable', { secret: setup?.secret, code }, t('Authenticator app is on'), () => setSetup(null))}
            >
              {error && <Banner variant="error" size="sm" description={error} />}
              {setup && (
                <img src={`data:image/svg+xml,${encodeURIComponent(renderSVG(setup.otpAuthUrl))}`} alt="QR code for your authenticator app" className="mx-auto h-44 w-44 rounded-lg bg-white p-2" />
              )}
              <div className="grid gap-1.5">
                <Text bold size="sm">{t('Or enter this key manually')}</Text>
                {setup && <div dir="ltr" className="min-w-0"><ClipboardText text={setup.secret} /></div>}
              </div>
              <CodeInput label={t('6-digit code')} value={code} onChange={setCode} />
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions dismissLabel={t('Cancel')}>
            <LayerDialog.Action type="submit" form="totp-enable" loading={busy} disabled={code.length !== 6}>
              {t('Turn on')}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>

      <LayerDialog.Root open={disableOpen} onOpenChange={(o) => !busy && setDisableOpen(o)}>
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{t('Turn off authenticator?')}</LayerDialog.Title>
          <LayerDialog.Description>{t('Enter a current code from your authenticator app to confirm.')}</LayerDialog.Description>
          <LayerDialog.Body>
            <form
              id="totp-disable"
              className="grid gap-4"
              onSubmit={submit('/api/admin/2fa/disable', { code }, t('Authenticator app is off'), () => setDisableOpen(false))}
            >
              {error && <Banner variant="error" size="sm" description={error} />}
              <CodeInput label={t('6-digit code')} value={code} onChange={setCode} />
            </form>
          </LayerDialog.Body>
          <LayerDialog.Actions dismissLabel={t('Cancel')}>
            <LayerDialog.Action type="submit" form="totp-disable" variant="destructive" loading={busy} disabled={code.length !== 6}>
              {t('Turn off')}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Root>
    </>
  );
}
