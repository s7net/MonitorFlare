import { useEffect, useState, type FormEvent } from 'react';
import { Banner, Button, Input, LayerDialog, SensitiveInput, Text } from '@cloudflare/kumo';
import { KeyIcon } from '@phosphor-icons/react';
import { browserSupportsWebAuthn, startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { api, errorMessage } from '../api';
import { Section, useToast } from './ui';
import { t, isFa } from '../i18n';

interface Passkey { id: string; name: string; rpID: string; createdAt: string }
interface Registration { token: string; options: PublicKeyCredentialCreationOptionsJSON }

export function Passkeys({ totp }: { totp: boolean }) {
  const toast = useToast();
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [action, setAction] = useState<'add' | Passkey | null>(null);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(false);
  const supported = window.isSecureContext && browserSupportsWebAuthn();
  const adding = action === 'add';

  async function load() {
    try {
      setKeys(await api<Passkey[]>('/api/admin/passkeys'));
      setLoadError(false);
    } catch { setLoadError(true); }
  }
  useEffect(() => { void load(); }, []);

  function open(next: typeof action) {
    setPassword('');
    setName('');
    setError('');
    setAction(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!action || busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'add') {
        const { token, options } = await api<Registration>('/api/admin/passkeys/options', {
          method: 'POST', json: { password, name: name.trim() },
        });
        const response = await startRegistration({ optionsJSON: options });
        await api('/api/admin/passkeys/register', { method: 'POST', json: { token, response } });
      } else {
        await api('/api/admin/passkeys/remove', { method: 'POST', json: { password, id: action.id } });
      }
      toast.success(adding ? t('Passkey added') : t('Passkey removed'));
      open(null);
      await load();
    } catch (err) {
      setError(err instanceof Error && err.name === 'NotAllowedError' ? t('Passkey setup was cancelled or timed out.') : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Section title={t('Passkeys')} description={t('Verify with a passkey after entering your password.')}
      footer={<Button variant="primary" icon={<KeyIcon />} disabled={!supported || loadError} onClick={() => open('add')}>{t('Add passkey')}</Button>}>
      <Text size="sm" variant="secondary">
        {isFa ? <>کلیدهای عبور روی <span dir="ltr">{location.hostname}</span> کار می‌کنند.</> : <>Passkeys work on {location.hostname}.</>} {totp ? t('You can also use your authenticator code.') : t('Set up an authenticator app as a backup before changing domains or devices.')}
      </Text>
      {!supported && <Banner variant="alert" title={t('Use a passkey-compatible browser over HTTPS.')} />}
      {loadError && <Banner variant="error" title={t('Could not load passkeys. Reload this page.')} />}
      {keys.map(key => <div key={key.id} className="flex items-center justify-between gap-3">
        <div className="grid min-w-0">
          <Text bold truncate>{key.name}</Text>
          <Text variant="secondary" size="sm">{key.rpID} · {new Date(key.createdAt).toLocaleDateString()}</Text>
        </div>
        <Button size="sm" variant="secondary-destructive" onClick={() => open(key)}>{t('Remove')}</Button>
      </div>)}
    </Section>
    <LayerDialog.Root open={!!action} onOpenChange={v => !v && !busy && open(null)}>
      <LayerDialog.Content size="sm">
        <LayerDialog.Title>{adding ? t('Add passkey') : t('Remove passkey')}</LayerDialog.Title>
        <LayerDialog.Description>
          {adding ? t('Confirm your password, then follow the prompt on your device.') :
            action && `${isFa ? `«\u2068${action.name}\u2069» از این حساب حذف شود؟` : `Remove “${action.name}” from this account?`} ${keys.length === 1 && !totp ? t('Sign-in will require only your password.') : ''}`}
        </LayerDialog.Description>
        <LayerDialog.Body>
          <form id="passkey-form" className="grid gap-4" onSubmit={submit}>
            {error && <Banner variant="error" description={error} />}
            {adding && <Input label={t('Passkey name')} placeholder={t('My laptop')} maxLength={64} required value={name} onChange={e => setName(e.target.value)} />}
            <SensitiveInput label={t('Current password')} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="passkey-form" variant={adding ? 'primary' : 'destructive'}
            loading={busy} disabled={!password || (adding && !name.trim())}>
            {adding ? t('Continue') : t('Remove passkey')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  </>;
}
