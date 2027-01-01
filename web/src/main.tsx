import './words-admin';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KumoLocaleProvider, Toasty, TooltipProvider } from '@cloudflare/kumo';
import { isFa } from './i18n';
import './index.css';
import './theme';
import { boot } from './api';
import { SetPasswordPage } from './pages/SetPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { AdminApp } from './admin/AdminApp';

// The panel and the pages that lead to it; visitors get public.tsx.
const View = boot.view === 'login' ? LoginPage : boot.view === 'password' ? SetPasswordPage : AdminApp;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Kumo's own words (optional field marker, dialog buttons) in Persian too. */}
    <KumoLocaleProvider translations={isFa ? { label: { optional: '(اختیاری)', tooltip: 'اطلاعات بیشتر' }, layerDialog: { close: 'بستن', cancel: 'انصراف' } } : undefined}>
      <TooltipProvider>
        <Toasty>
          <View />
        </Toasty>
      </TooltipProvider>
    </KumoLocaleProvider>
  </StrictMode>,
);
