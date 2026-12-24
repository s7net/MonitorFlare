import { Input } from '@cloudflare/kumo';

/** The six digits of an authenticator app, named so that password managers fill them. No maxLength: it would cut a pasted "123 456". */
export function CodeInput({ label, value, onChange, size, autoFocus }: {
  label: string; value: string; onChange: (code: string) => void; size?: 'lg'; autoFocus?: boolean;
}) {
  return (
    <Input id="totp" name="totp" label={label} size={size} dir="ltr" inputMode="numeric" autoComplete="one-time-code" required autoFocus={autoFocus}
      placeholder="123456" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} />
  );
}
