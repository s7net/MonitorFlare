import { useState, type FormEvent } from 'react';
import { renderSVG } from 'uqr';
import { Badge, Banner, Button, ClipboardText, Input, LayerDialog, Text } from '@cloudflare/kumo';
import { ShieldCheckIcon } from '@phosphor-icons/react';
import { api, boot, errorMessage, setAuthCookie } from '../api';
import { Passkeys } from './Passkeys';
import type { SettingsProps } from './AdminApp';
import { CurrentPassword, NOT_A_LOGIN, PageHeader, Section, useToast } from './ui';
import { t } from '../i18n';

interface Setup {
  secret: string;
  otpAuthUrl: string;
}

function CodeInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Input
      label={t('6-digit code')}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      required
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      placeholder="123456"
    />
  );
}

function UsernameSection({ reload }: { reload: () => Promise<void> }) {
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

function PasswordSection() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mismatch = confirm.length > 0 && confirm !== next;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<{ token: string }>('/api/admin/password', { method: 'POST', json: { currentPassword: current, newPassword: next } });
      setAuthCookie(res.token);
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success(t('Password changed'), t('Other signed-in sessions were signed out.'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Section
        title={t('Password')}
        description={t('Changing it signs out every other session.')}
        footer={
          <Button type="submit" variant="primary" loading={busy} disabled={!current || next.length < 8 || confirm !== next}>
            {t('Change password')}
          </Button>
        }
      >
        {error && <Banner variant="error" size="sm" description={error} />}
        <CurrentPassword label={t('Current password')} value={current} onChange={setCurrent} />
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Input
            type="password"
            dir="ltr"
            label={t('New password')}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            description={t('At least 8 characters.')}
          />
          <Input
            type="password"
            dir="ltr"
            label={t('Confirm new password')}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={mismatch ? { message: t('Passwords do not match'), match: true } : undefined}
          />
        </div>
      </Section>
    </form>
  );
}

export function SecuritySection({ settings, reload }: SettingsProps) {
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
      <PageHeader title={t('Security')} description={t('Protect the admin panel.')} />
      <div className="grid gap-8">
      <UsernameSection reload={reload} />
      <PasswordSection />
      <Passkeys totp={enabled} />
      <Section
        title={t('Authenticator app')}
        description={t('Ask for a code from an authenticator app (Google Authenticator, 1Password, Authy) at sign-in.')}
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
      </div>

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
                {setup && <ClipboardText text={setup.secret} />}
              </div>
              <CodeInput value={code} onChange={setCode} />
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
              <CodeInput value={code} onChange={setCode} />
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
