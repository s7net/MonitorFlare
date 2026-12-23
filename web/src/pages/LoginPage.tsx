import { useState, type FormEvent } from 'react';
import { Banner, Button, Input, LayerCard, Text } from '@cloudflare/kumo';
import { LockKeyIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage, setAuthCookie } from '../api';
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { LangToggle, ThemeToggle } from '../components/common';
import { t } from '../i18n';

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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      setError(err instanceof Error && err.name === 'NotAllowedError' ? t('Passkey request cancelled or timed out.') : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-kumo-canvas">
      <div className="flex justify-end p-3">
        <LangToggle />
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-start justify-center px-4 pt-[12vh]">
        <form onSubmit={submit} className="grid w-full max-w-sm gap-6">
          <div className="grid gap-1.5 text-center">
            <LockKeyIcon size={32} className="mx-auto text-kumo-brand" />
            <Text variant="heading" size="lg" as="h1">
              {step ? t('Two-factor authentication') : t('Sign in to MonitorFlare')}
            </Text>
            <Text variant="secondary">
              {!step ? t('Use the admin credentials from your installation.') : step.options
                ? step.totp ? t('Use a passkey or enter your authenticator code.') : t('Use your passkey to finish signing in.')
                : t('Enter the 6-digit code from your authenticator app.')}
            </Text>
          </div>

          <LayerCard>
            <LayerCard.Primary className="grid gap-4 px-5 py-4">
              {error && <Banner variant="error" size="sm" icon={<WarningCircleIcon weight="fill" />} description={error} />}
              {step?.options && (
                <Button type="button" variant="primary" className="w-full justify-center" loading={busy} onClick={() => submit()}>{t('Use passkey')}</Button>
              )}
              {step ? step.totp && (
                <Input
                  label={t('Authentication code')}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              ) : (
                <>
                  <Input label={t('Username')} autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
                  <Input
                    label={t('Password')}
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </>
              )}
              {(!step || step.totp) && <Button type="submit" className="w-full justify-center" variant={step?.options ? 'secondary' : 'primary'} loading={busy} disabled={step ? code.length !== 6 : !username || !password}>
                {step ? t('Verify code') : t('Sign in')}
              </Button>}
              {step && (
                <Button type="button" variant="ghost" className="w-full justify-center" disabled={busy} onClick={reset}>
                  {t('Back to sign in')}
                </Button>
              )}
            </LayerCard.Primary>
          </LayerCard>
        </form>
      </main>
    </div>
  );
}
