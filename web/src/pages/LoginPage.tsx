import { useState, type FormEvent } from 'react';
import { Banner, Button, Input, LayerCard, Text } from '@cloudflare/kumo';
import { LockKeyIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage } from '../api';
import { ThemeToggle } from '../components/common';

function setSession(token: string) {
  document.cookie =
    `auth=${token};path=/;max-age=86400;SameSite=Strict` + (location.protocol === 'https:' ? ';Secure' : '');
  location.href = boot.adminPath;
}

export function LoginPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [preAuthToken, setPreAuthToken] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (preAuthToken) {
        const res = await api<{ token: string }>('/api/auth/verify-2fa', { method: 'POST', json: { preAuthToken, code } });
        setSession(res.token);
      } else {
        const res = await api<{ token?: string; requires2FA?: boolean; preAuthToken?: string }>('/api/auth/login', {
          method: 'POST',
          json: { username, password },
        });
        if (res.requires2FA && res.preAuthToken) setPreAuthToken(res.preAuthToken);
        else if (res.token) setSession(res.token);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-kumo-canvas">
      <div className="flex justify-end p-3">
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-start justify-center px-4 pt-[12vh]">
        <form onSubmit={submit} className="grid w-full max-w-sm gap-6">
          <div className="grid gap-1.5 text-center">
            <LockKeyIcon size={32} className="mx-auto text-kumo-brand" />
            <Text variant="heading" size="lg" as="h1">
              {preAuthToken ? 'Two-factor authentication' : 'Sign in to MonitorFlare'}
            </Text>
            <Text variant="secondary">
              {preAuthToken ? 'Enter the 6-digit code from your authenticator app.' : 'Use the admin credentials from your installation.'}
            </Text>
          </div>

          <LayerCard>
            <LayerCard.Primary className="grid gap-4 px-5 py-4">
              {error && <Banner variant="error" size="sm" icon={<WarningCircleIcon weight="fill" />} description={error} />}
              {preAuthToken ? (
                <Input
                  label="Authentication code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              ) : (
                <>
                  <Input label="Username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
                  <Input
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </>
              )}
              <Button type="submit" variant="primary" loading={busy} disabled={preAuthToken ? code.length !== 6 : !username || !password}>
                {preAuthToken ? 'Verify' : 'Sign in'}
              </Button>
              {preAuthToken && (
                <Button variant="ghost" onClick={() => { setPreAuthToken(null); setCode(''); }}>
                  Back to sign in
                </Button>
              )}
            </LayerCard.Primary>
          </LayerCard>
        </form>
      </main>
    </div>
  );
}
