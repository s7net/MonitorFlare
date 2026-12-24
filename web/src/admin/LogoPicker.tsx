import { useState } from 'react';
import { Button, Input } from '@cloudflare/kumo';
import { UploadSimpleIcon } from '@phosphor-icons/react';
import { t } from '../i18n';

/** An image, uploaded or by address. The tile shows it and opens the file chooser. */
export function LogoPicker({ value, onChange, onInvalid }: { value: string; onChange: (value: string) => void; onInvalid?: (invalid: boolean) => void }) {
  // An address is only loaded once it is typed in full.
  const [shown, setShown] = useState(value);
  const [error, setError] = useState('');
  const fail = (message: string) => { setError(message); onInvalid?.(Boolean(message)); };
  const update = (next: string, show = next) => { fail(''); setShown(show); onChange(next); };

  function upload(file: File) {
    // A refused file changes nothing, so what was chosen before can still be saved.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 65536) return setError(t('Choose a PNG, JPEG or WebP up to 64 KB.'));
    const reader = new FileReader();
    reader.onload = () => update(String(reader.result));
    reader.onerror = () => setError(t('Could not read this file.'));
    reader.readAsDataURL(file);
  }

  return (
    <div className="flex items-start gap-4">
      <label title={t('Upload logo (up to 64 KB)')}
        className={`grid size-18 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-xl border bg-kumo-fill/40 text-kumo-subtle transition-colors hover:bg-kumo-fill has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-kumo-brand ${shown ? 'border-kumo-line' : 'border-dashed border-kumo-contrast/30'}`}>
        {shown ? <img key={shown} src={shown} alt="" referrerPolicy="no-referrer" className="size-full object-contain p-2" onError={() => fail(t('Could not display this logo.'))} />
          : <UploadSimpleIcon size={22} />}
        <input type="file" aria-label={t('Upload logo (up to 64 KB)')} accept="image/png,image/jpeg,image/webp" className="sr-only"
          onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file); e.target.value = ''; }} />
      </label>
      <div className="grid min-w-0 flex-1 gap-2">
        {value.startsWith('data:') ? <p className="flex h-9 items-center text-sm">{t('Uploaded image')}</p>
          : <Input aria-label={t('Logo URL')} type="url" required={false} placeholder="https://example.com/logo.png" value={value}
              onChange={(e) => update(e.target.value, '')} onBlur={(e) => setShown(e.target.value.trim())} />}
        {error ? <p role="alert" className="text-[13px] text-kumo-danger">{error}</p>
          : <p className="text-[13px] text-kumo-subtle">{t('Click the tile to upload a PNG, JPEG or WebP up to 64 KB, or enter an address.')}</p>}
        {value && <Button type="button" size="sm" className="w-fit" onClick={() => update('')}>{t('Remove logo')}</Button>}
      </div>
    </div>
  );
}
