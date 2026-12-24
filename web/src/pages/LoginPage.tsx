import { useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, Input } from '@cloudflare/kumo';
import { ArrowLeftIcon, ArrowRightIcon, FingerprintIcon, PulseIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage, setAuthCookie } from '../api';
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { LangToggle, ThemeToggle, cachedBrand, type Brand } from '../components/common';
import { PROVIDER } from '../admin/AccountsSection';
import { UptimeWall } from '../components/StatusTools';
import { isFa, t } from '../i18n';

interface Step {
  preAuthToken: string;
  totp: boolean;
  options?: PublicKeyCredentialRequestOptionsJSON;
}

function setSession(token: string) {
  setAuthCookie(token);
  location.href = boot.adminPath;
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState(() => {
    const reason = new URLSearchParams(location.search).get('oauth');
    return reason === 'denied' ? t('This account has no access to the panel. Ask the owner to add it.')
      : reason ? t('Sign-in did not finish. Try again.') : '';
  });
  const [busy, setBusy] = useState(false);
  const [brand, setBrand] = useState<Brand | null>(cachedBrand);
  // Only the name and logo: the site's custom script must not run next to a password field.
  useEffect(() => { api<Brand>('/api/settings').then(setBrand).catch(() => {}); }, []);

  function reset() {
    setStep(null);
    setCode('');
    setPassword('');
    setError('');
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    let sent = false;
    try {
      if (step) {
        const response = !e && step.options ? await startAuthentication({ optionsJSON: step.options }) : undefined;
        sent = true;
        const res = await api<{ token: string }>('/api/auth/verify-2fa', {
          method: 'POST', json: { preAuthToken: step.preAuthToken, ...(response ? { response } : { code }) },
        });
        setSession(res.token);
      } else {
        const res = await api<Step | { token: string }>('/api/auth/login', {
          method: 'POST', json: { username, password },
        });
        if ('token' in res) setSession(res.token);
        else { setPassword(''); setStep(res); }
      }
    } catch (err) {
      if (sent) reset();
      setError(err instanceof Error && err.name === 'NotAllowedError' ? t('Passkey request cancelled or timed out.') : t(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  }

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
            <LangToggle />
            <ThemeToggle />
          </div>
        </header>
        <main className="flex flex-1 items-center justify-center pt-6 pb-24">
          <form onSubmit={submit} className="grid w-full max-w-sm gap-8">
            <div className="grid gap-2">
              {step && (
                <button type="button" disabled={busy} onClick={reset}
                  className="mb-4 flex w-fit cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent p-0 text-sm text-kumo-subtle hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-offset-4">
                  {isFa ? <ArrowRightIcon size={16} /> : <ArrowLeftIcon size={16} />}
                  {t('Back to sign in')}
                </button>
              )}
              <h1 className="text-3xl">{step ? t('Two-factor authentication') : t('Sign in to the panel')}</h1>
              <p className="text-sm text-kumo-subtle">
                {!step ? t('Use the admin credentials from your installation.') : step.options
                  ? step.totp ? t('Use a passkey or enter your authenticator code.') : t('Use your passkey to finish signing in.')
                  : t('Enter the 6-digit code from your authenticator app.')}
              </p>
            </div>

            <div className="grid gap-5">
              {error && <Banner variant="error" size="sm" icon={<WarningCircleIcon weight="fill" />} description={error} />}
              {step?.options && (
                <Button type="button" size="lg" variant="primary" className="w-full justify-center" icon={FingerprintIcon} loading={busy} onClick={() => submit()}>{t('Use passkey')}</Button>
              )}
              {step?.options && step.totp && (
                <div className="flex items-center gap-3 text-sm text-kumo-subtle before:h-px before:flex-1 before:bg-kumo-line after:h-px after:flex-1 after:bg-kumo-line">{t('or')}</div>
              )}
              {step ? step.totp && (
                <Input
                  label={t('Authentication code')}
                  size="lg"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              ) : (
                <>
                  <Input label={t('Username')} size="lg" dir="ltr" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
                  <Input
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
              {(!step || step.totp) && <Button type="submit" size="lg" className="mt-1 w-full justify-center" variant={step?.options ? 'secondary' : 'primary'} loading={busy} disabled={step ? code.length !== 6 : !username || !password}>
                {step ? t('Verify code') : t('Sign in')}
              </Button>}
              {!step && !!boot.oauth?.length && <>
                <div className="flex items-center gap-3 text-sm text-kumo-subtle before:h-px before:flex-1 before:bg-kumo-line after:h-px after:flex-1 after:bg-kumo-line">{t('or')}</div>
                <div className="grid gap-2.5">
                  {boot.oauth.map((p) => {
                    const { name, Icon } = PROVIDER[p];
                    return (
                      <a key={p} href={`/api/auth/oauth/${p}?panel=${encodeURIComponent(boot.adminPath)}`}
                        className="flex h-10 items-center justify-center gap-2.5 rounded-lg border border-kumo-line text-sm font-medium text-kumo-default no-underline transition-colors hover:bg-kumo-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand">
                        <Icon size={20} />{isFa ? `ورود با ${name === 'GitHub' ? 'گیت‌هاب' : 'گوگل'}` : `Sign in with ${name}`}
                      </a>
                    );
                  })}
                </div>
              </>}
            </div>
          </form>
        </main>
      </div>
      <div className="sticky top-0 h-screen bg-[#0a0a0a] p-10 max-lg:hidden"><UptimeWall /></div>
    </div>
  );
}
