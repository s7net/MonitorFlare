import { useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, Input, Loader } from '@cloudflare/kumo';
import { CheckCircleIcon, CircleIcon, CopyIcon, DiceFiveIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, errorMessage, setAuthCookie } from '../api';
import { AuthLayout } from './LoginPage';
import { t } from '../i18n';
import { generatePassword, isStrongPassword, passwordRules } from '../../../src/shared/password-rules';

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
  // Shown in full until the field is edited, so it can be copied or written down.
  const [generated, setGenerated] = useState('');
  const [copied, setCopied] = useState(false);
  const strong = isStrongPassword(password, username ?? '');
  const mismatch = again.length > 0 && again !== password;

  useEffect(() => {
    history.replaceState(null, '', location.pathname);
    document.title = t('Choose your password');
    api<{ username: string }>('/api/auth/set-password', { method: 'POST', json: { code } })
      .then((r) => setUsername(r.username)).catch((err) => setClosed(t(errorMessage(err))));
  }, []);

  function generate() {
    const next = generatePassword(username!);
    setPassword(next);
    setAgain(next);
    setGenerated(next);
    setCopied(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !strong || again !== password) return;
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
            <Input label={t('New password')} size="lg" dir="ltr" type="password" autoComplete="new-password" autoFocus maxLength={200} aria-describedby="password-rules"
              value={password} onChange={(e) => { setPassword(e.target.value); setGenerated(''); }} />
            <div className="-mt-2 grid gap-3">
              <Button type="button" variant="secondary" icon={<DiceFiveIcon />} className="w-full justify-center" onClick={generate}>
                {generated ? t('Generate another password') : t('Generate a 16-character password')}
              </Button>
              {generated && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-kumo-line bg-kumo-fill/50 py-1.5 ps-3 pe-1.5">
                  <output dir="ltr" className="min-w-0 break-all font-[ui-monospace,Menlo,Consolas,monospace] text-sm select-all">{generated}</output>
                  <Button type="button" size="sm" variant="ghost" icon={<CopyIcon />} onClick={() => navigator.clipboard.writeText(generated).then(() => setCopied(true), () => {})}>
                    {copied ? t('Copied') : t('Copy')}
                  </Button>
                </div>
              )}
              {generated && <p className="text-[13px] text-kumo-subtle">{t('Save it now, in your password manager for example. It is not shown again.')}</p>}
              <ul id="password-rules" className="grid gap-1.5 text-[13px]">
                {passwordRules(password, username).map((r) => (
                  <li key={r.text} className={`flex items-center gap-2 ${r.ok && password ? 'text-kumo-success' : 'text-kumo-subtle'}`}>
                    {r.ok && password ? <CheckCircleIcon size={16} weight="fill" className="shrink-0" /> : <CircleIcon size={16} className="shrink-0" />}
                    {t(r.text)}<span className="sr-only">{r.ok && password ? t('Done') : t('Not yet')}</span>
                  </li>
                ))}
              </ul>
            </div>
            <Input label={t('Repeat the password')} size="lg" dir="ltr" type="password" autoComplete="new-password"
              value={again} onChange={(e) => setAgain(e.target.value)} error={mismatch ? t('The passwords do not match.') : undefined} />
            <Button type="submit" size="lg" variant="primary" className="mt-1 w-full justify-center" loading={busy} disabled={!strong || again !== password}>
              {t('Save and sign in')}
            </Button>
          </div>
        )}
      </form>
    </AuthLayout>
  );
}
