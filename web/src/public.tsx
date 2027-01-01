import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme';
import { boot } from './api';
import { StatusPage } from './pages/StatusPage';
import { ServicePage } from './pages/ServicePage';
import { IncidentPage } from './pages/IncidentPage';
import { ErrorPage } from './pages/ErrorPage';

// What visitors download: no panel code and only the styles in public.css.
const VIEWS: Partial<Record<string, () => React.ReactNode>> = { incident: IncidentPage, service: ServicePage, notfound: ErrorPage, forbidden: ErrorPage };
const View = VIEWS[boot.view] ?? StatusPage;

createRoot(document.getElementById('root')!).render(<StrictMode><View /></StrictMode>);
