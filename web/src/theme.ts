import { useEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';

const media = window.matchMedia('(prefers-color-scheme: dark)');

function apply(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'system' && media.matches);
  document.documentElement.setAttribute('data-mode', dark ? 'dark' : 'light');
}

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(() => (localStorage.getItem('theme') as ThemeMode) || 'system');
  useEffect(() => {
    apply(mode);
    localStorage.setItem('theme', mode);
    const onChange = () => apply(mode);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [mode]);
  return [mode, setMode] as const;
}

apply((localStorage.getItem('theme') as ThemeMode) || 'system');
