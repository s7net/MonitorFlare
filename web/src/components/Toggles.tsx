import { Button, Tooltip } from '@cloudflare/kumo';
import { TranslateIcon } from '@phosphor-icons/react';
import { langLabel, switchLang, useThemeToggle } from './common';

// Kumo's tooltip is heavy, so these stay out of common.tsx, which the public pages download.
export const LangButton = () => <Button variant="ghost" shape="square" icon={<TranslateIcon size={16} />} aria-label={langLabel} title={langLabel} onClick={switchLang} />;

export function ThemeButton() {
  const { Icon, title, label, onClick } = useThemeToggle();
  return <Tooltip content={title} render={<Button variant="ghost" shape="square" icon={<Icon size={16} />} aria-label={label} onClick={onClick} />} />;
}
