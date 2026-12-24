import { useState } from 'react';
import { Button, Input } from '@cloudflare/kumo';
import { CheckCircleIcon, CircleIcon, CopyIcon, DiceFiveIcon } from '@phosphor-icons/react';
import { t } from '../i18n';
import { generatePassword, isStrongPassword, passwordRules } from '../../../src/shared/password-rules';

// The same rules in the form Safari and 1Password read when they make a password.
const RULES = { passwordrules: 'minlength: 16; required: lower; required: upper; required: digit; required: [-!#$%&*+=?@_];' };

/** Choosing a password: both fields, the generator and the rules. Reports the password once it can be saved, and '' until then. */
export function NewPassword({ username, onChange, size, autoFocus }: {
  username: string; onChange: (password: string) => void; size?: 'lg'; autoFocus?: boolean;
}) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  // Shown in full until the field is edited, so it can be copied or written down.
  const [generated, setGenerated] = useState('');
  const [copied, setCopied] = useState(false);
  const mismatch = again.length > 0 && again !== password;

  function update(next: string, repeated: string) {
    setPassword(next);
    setAgain(repeated);
    onChange(repeated === next && isStrongPassword(next, username) ? next : '');
  }

  function generate() {
    const next = generatePassword(username);
    update(next, next);
    setGenerated(next);
    setCopied(false);
  }

  return (
    <div className="grid gap-5">
      <Input id="new-password" name="new-password" {...RULES} label={t('New password')} size={size} dir="ltr" type="password" autoComplete="new-password" autoFocus={autoFocus} maxLength={200} aria-describedby="password-rules"
        value={password} onChange={(e) => { update(e.target.value, again); setGenerated(''); }} />
      <div className="-mt-2 grid gap-3">
        <Button type="button" variant="secondary" icon={<DiceFiveIcon />} className="w-full justify-center" onClick={generate}>
          {generated ? t('Generate another password') : t('Generate a random password')}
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
      <Input id="confirm-password" name="confirm-password" label={t('Repeat the password')} size={size} dir="ltr" type="password" autoComplete="new-password"
        value={again} onChange={(e) => update(password, e.target.value)} error={mismatch ? t('The passwords do not match.') : undefined} />
    </div>
  );
}
