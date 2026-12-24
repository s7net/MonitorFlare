import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { KumoLocaleProvider, Toasty, TooltipProvider } from '@cloudflare/kumo';
import { isFa } from './i18n';
import './index.css';
import './theme';
import { boot } from './api';
import { StatusPage } from './pages/StatusPage';
import { ServicePage } from './pages/ServicePage';
import { IncidentPage } from './pages/IncidentPage';
import { ErrorPage } from './pages/ErrorPage';
import { SetPasswordPage } from './pages/SetPasswordPage';
import { LoginPage } from './pages/LoginPage';
import { AdminApp } from './admin/AdminApp';

const VIEWS = { status: StatusPage, uptime: StatusPage, incidents: StatusPage, incident: IncidentPage, service: ServicePage, notfound: ErrorPage, forbidden: ErrorPage, password: SetPasswordPage, login: LoginPage, admin: AdminApp };
const View = VIEWS[boot.view] ?? StatusPage;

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
