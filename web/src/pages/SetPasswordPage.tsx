import { useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, Input, Loader } from '@cloudflare/kumo';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { api, errorMessage, setAuthCookie } from '../api';
import { AuthLayout } from './LoginPage';
import { t } from '../i18n';

// Read once and taken out of the address bar and history, so the link is not left behind on a shared computer.
const code = location.hash.slice(1);

/** Opened from the one-time link the owner sends: the person chooses their own password. */
export function SetPasswordPage() {
  const [username, setUsername] = useState<string>();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [closed, setClosed] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && again !== password;

  useEffect(() => {
    history.replaceState(null, '', location.pathname);
    document.title = t('Choose your password');
    api<{ username: string }>('/api/auth/set-password', { method: 'POST', json: { code } })
      .then((r) => setUsername(r.username)).catch((err) => setClosed(t(errorMessage(err))));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || mismatch) return;
    setBusy(true);
    setError('');
    try {
      const { token, adminPath } = await api<{ token: string; adminPath: string }>('/api/auth/set-password', { method: 'POST', json: { code, password } });
      setAuthCookie(token);
      location.replace(adminPath);
    } catch (err) {
      setError(t(errorMessage(err)));
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form onSubmit={submit} className="grid w-full max-w-sm gap-8">
        <div className="grid gap-2">
          <h1 className="text-3xl">{closed ? t('This link does not work') : t('Choose your password')}</h1>
          <p className="text-sm text-kumo-subtle">{closed || t('You will sign in to the panel with this username and password. The link works only once.')}</p>
        </div>
        {!closed && !username && <div className="flex justify-center"><Loader /></div>}
        {username && (
          <div className="grid gap-5">
            {error && <Banner variant="error" size="sm" icon={<WarningCircleIcon weight="fill" />} description={error} />}
            {/* Read-only, not disabled: password managers skip disabled fields. */}
            <Input label={t('Username')} size="lg" dir="ltr" autoComplete="username" readOnly tabIndex={-1} value={username}
              className="pointer-events-none cursor-not-allowed select-none bg-kumo-fill! text-kumo-subtle!" />
            <Input label={t('New password')} size="lg" dir="ltr" type="password" autoComplete="new-password" autoFocus minLength={8} maxLength={200}
              value={password} onChange={(e) => setPassword(e.target.value)} description={t('At least 8 characters.')} />
            <Input label={t('Repeat the password')} size="lg" dir="ltr" type="password" autoComplete="new-password"
              value={again} onChange={(e) => setAgain(e.target.value)} error={mismatch ? t('The passwords do not match.') : undefined} />
            <Button type="submit" size="lg" variant="primary" className="mt-1 w-full justify-center" loading={busy} disabled={password.length < 8 || again !== password}>
              {t('Save and sign in')}
            </Button>
          </div>
        )}
      </form>
    </AuthLayout>
  );
}
