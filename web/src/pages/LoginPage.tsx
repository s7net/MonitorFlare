import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Banner, Button, Input } from '@cloudflare/kumo';
import { ArrowLeftIcon, ArrowRightIcon, FingerprintIcon, PulseIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage, setAuthCookie } from '../api';
import { browserSupportsWebAuthn, startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { cachedBrand, type Brand } from '../components/common';
import { LangButton, ThemeButton } from '../components/Toggles';
import { CodeInput } from '../components/CodeInput';
import { UptimeWall } from '../components/StatusTools';
import { isFa, t } from '../i18n';

interface Step { preAuthToken: string }

const PASSKEY = Boolean(boot.passkey) && window.isSecureContext && browserSupportsWebAuthn();

function setSession(token: string) {
  setAuthCookie(token);
  location.href = boot.adminPath;
}

/** The picture and header around every form that asks for a password. */
export function AuthLayout({ children }: { children: ReactNode }) {
  const [brand, setBrand] = useState<Brand | null>(cachedBrand);
  // Only the name and logo: the site's custom script must not run next to a password field.
  useEffect(() => { api<Brand>('/api/settings').then(setBrand).catch(() => {}); }, []);
  return (
    <div className="mf-admin grid min-h-screen bg-kumo-base lg:grid-cols-[minmax(26rem,5fr)_7fr]">
      <div className="flex min-w-0 flex-col px-5 sm:px-10">
        <header className="flex h-16 items-center justify-between gap-3">
          <a href="/" className="flex min-w-0 items-center gap-2.5 text-kumo-default no-underline">
            {brand?.brandLogoUrl
              ? <img src={brand.brandLogoUrl} alt="" className="size-7 shrink-0 rounded-md object-contain" />
              : <PulseIcon size={22} className="shrink-0" />}
            <span className="truncate text-base font-semibold">{(isFa && brand?.brandNameFa?.trim()) || brand?.brandName || ''}</span>
          </a>
          <div className="-me-2 flex shrink-0">
            <LangButton />
            <ThemeButton />
          </div>
        </header>
        <main className="flex flex-1 items-center justify-center pt-6 pb-24">
          {children}
        </main>
      </div>
      <div className="sticky top-0 h-screen bg-[#0a0a0a] p-10 max-lg:hidden"><UptimeWall /></div>
    </div>
  );
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'form' | 'passkey' | false>(false);

  // Password managers look at a page again when its address changes, and then fill the code.
  useEffect(() => { history.replaceState(null, '', location.pathname + location.search + (step ? '#2fa' : '')); }, [step]);

  function reset() {
    setStep(null);
    setCode('');
    setPassword('');
    setError('');
  }

  async function withPasskey() {
    if (busy) return;
    setBusy('passkey');
    setError('');
    try {
      const { token, options } = await api<{ token: string; options: PublicKeyCredentialRequestOptionsJSON }>('/api/auth/passkey/options', { method: 'POST' });
      const response = await startAuthentication({ optionsJSON: options });
      setSession((await api<{ token: string }>('/api/auth/passkey', { method: 'POST', json: { token, response } })).token);
    } catch (err) {
      setError(err instanceof Error && err.name === 'NotAllowedError' ? t('Passkey request cancelled or timed out.') : t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy('form');
    setError('');
    // From the form itself: a browser can fill the fields without React hearing of it.
    const login = !step ? Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement)) : undefined;
    try {
      if (step) {
        const res = await api<{ token: string }>('/api/auth/verify-2fa', {
          method: 'POST', json: { preAuthToken: step.preAuthToken, code },
        });
        setSession(res.token);
      } else {
        const res = await api<Step | { token: string }>('/api/auth/login', {
          method: 'POST', json: login,
        });
        if ('token' in res) setSession(res.token);
        else { setPassword(''); setStep(res); }
      }
    } catch (err) {
      // Each second step works once.
      if (step) reset();
      setError(t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form method="post" onSubmit={submit} className="grid w-full max-w-sm gap-8">
        <div className="grid gap-2">
          {step && (
            <button type="button" disabled={!!busy} onClick={reset}
              className="mb-4 flex w-fit cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent p-0 text-sm text-kumo-subtle hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-offset-4">
              {isFa ? <ArrowRightIcon size={16} /> : <ArrowLeftIcon size={16} />}
              {t('Back to sign in')}
            </button>
          )}
          <h1 className="text-3xl">{step ? t('Two-factor authentication') : t('Sign in to the panel')}</h1>
          <p className="text-sm text-kumo-subtle">
            {step ? t('Enter the 6-digit code from your authenticator app.') : t('Enter your username and password.')}
          </p>
        </div>

        <div className="grid gap-5">
          {error && <Banner variant="error" size="sm" icon={<WarningCircleIcon weight="fill" />} description={error} />}
          {step ? (
            <CodeInput label={t('Authentication code')} size="lg" autoFocus value={code} onChange={setCode} />
          ) : (
            <>
              <Input id="username" name="username" required autoCapitalize="none" spellCheck={false} label={t('Username')} size="lg" dir="ltr" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
              <Input
                id="password"
                name="password"
                required
                label={t('Password')}
                size="lg"
                dir="ltr"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </>
          )}
          <Button type="submit" size="lg" className="mt-1 w-full justify-center" variant="primary" loading={busy === 'form'} disabled={!!busy || (!!step && code.length !== 6)}>
            {step ? t('Verify code') : t('Sign in')}
          </Button>
          {PASSKEY && !step && (
            <>
              <div className="flex items-center gap-3 text-sm text-kumo-subtle before:h-px before:flex-1 before:bg-kumo-line after:h-px after:flex-1 after:bg-kumo-line">{t('or')}</div>
              <Button type="button" size="lg" className="w-full justify-center" icon={FingerprintIcon} loading={busy === 'passkey'} disabled={!!busy} onClick={withPasskey}>{t('Sign in with a passkey')}</Button>
            </>
          )}
        </div>
      </form>
    </AuthLayout>
  );
}
