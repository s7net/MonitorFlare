import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { Banner, Loader, Sidebar } from '@cloudflare/kumo';
import { ArrowSquareOutIcon,
  BellIcon,
  CloudArrowDownIcon,
  DatabaseIcon,
  FlaskIcon,
  FoldersIcon,
  GearSixIcon,
  HardDrivesIcon,
  MegaphoneIcon,
  PulseIcon,
  ShieldCheckIcon,
  TextAaIcon,
  UserIcon,
  UsersThreeIcon,
  WrenchIcon, ChartBarIcon, ShareNetworkIcon } from '@phosphor-icons/react';
import { api, boot, canEdit, canSee, errorMessage, isOwner, keepSession } from '../api';
import type { Area } from '../../../src/shared/access';
import type { Settings } from '../types';
import { cachedBrand, rememberBrand } from '../components/common';
import { LangButton, ThemeButton } from '../components/Toggles';
import { BackLink, ErrorMessage } from '../pages/ErrorPage';
import { useToast } from './ui';
import { GroupsSection } from './GroupsSection';
import { ServicesSection } from './ServicesSection';
import { TesterSection } from './TesterSection';
import { AgentsSection } from './AgentsSection';
import { NodesSection } from './NodesSection';
import { UsageSection } from './UsageSection';
import { NotificationsSection } from './NotificationsSection';
import { IncidentsSection } from './IncidentsSection';
import { MaintenanceSection } from './MaintenanceSection';
import { AppearanceSection, TemplatesSection } from './SettingsSections';
import { AccountsSection } from './AccountsSection';
import { AccountMenu, ProfileSection } from './ProfileSection';
import { BackupSection } from './BackupSection';
import { UpdatesSection } from './UpdatesSection';
import { useUpdate } from './UpdateBar';
import { isFa, t } from '../i18n';

export interface SettingsProps {
  settings: Settings;
  save: (patch: Partial<Settings>, successMessage?: string) => Promise<boolean>;
  reload: () => Promise<void>;
  update: ReturnType<typeof useUpdate>;
}

type SectionDef = {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  group: string;
  /** Whose access level decides about it. Without one it is open to everyone, or to the owner alone. */
  area?: Area;
  owner?: boolean;
  render: (p: SettingsProps) => JSX.Element;
};

const ALL_SECTIONS: SectionDef[] = [
  { id: 'services', area: 'services', label: 'Services', icon: PulseIcon, group: 'Monitoring', render: (p) => <ServicesSection settings={p.settings} save={p.save} reload={p.reload} /> },
  { id: 'groups', area: 'groups', label: 'Groups', icon: FoldersIcon, group: 'Monitoring', render: (p) => <GroupsSection {...p} /> },
  { id: 'nodes', area: 'services', label: 'Servers', icon: HardDrivesIcon, group: 'Monitoring', render: () => <NodesSection /> },
  { id: 'agents', area: 'services', label: 'Agents', icon: ShareNetworkIcon, group: 'Monitoring', render: (p) => <AgentsSection {...p} /> },
  { id: 'incidents', area: 'incidents', label: 'Announcements', icon: MegaphoneIcon, group: 'Monitoring', render: () => <IncidentsSection /> },
  { id: 'maintenance', area: 'maintenance', label: 'Maintenance', icon: WrenchIcon, group: 'Monitoring', render: () => <MaintenanceSection /> },
  { id: 'tester', area: 'services', label: t('Test a check'), icon: FlaskIcon, group: 'Monitoring', render: () => <TesterSection /> },
  { id: 'notifications', area: 'notifications', label: 'Notifications', icon: BellIcon, group: 'Alerts', render: (p) => <NotificationsSection reload={p.reload} /> },
  { id: 'templates', area: 'templates', label: t('Alert templates'), icon: TextAaIcon, group: 'Alerts', render: (p) => <TemplatesSection {...p} /> },
  { id: 'profile', label: 'Profile', icon: UserIcon, group: 'Management', render: (p) => <ProfileSection {...p} /> },
  { id: 'appearance', area: 'appearance', label: 'Settings', icon: GearSixIcon, group: 'Management', render: (p) => <AppearanceSection {...p} /> },
  { id: 'accounts', owner: true, label: 'Admins', icon: UsersThreeIcon, group: 'Management', render: () => <AccountsSection /> },
  { id: 'backup', owner: true, label: t('Backup and restore'), icon: DatabaseIcon, group: 'Management', render: (p) => <BackupSection {...p} /> },
  { id: 'usage', owner: true, label: 'Usage', icon: ChartBarIcon, group: 'Management', render: (p) => <UsageSection {...p} /> },
  { id: 'updates', owner: true, label: 'Updates', icon: CloudArrowDownIcon, group: 'Management', render: (p) => <UpdatesSection {...p} /> },
];
// The tester only runs checks, so it needs more than looking.
const SECTIONS = ALL_SECTIONS.filter((s) => (s.id === 'tester' ? canEdit('services') : s.area ? canSee(s.area) : isOwner || !s.owner));
/** Shown for a section above the signed-in account's level. */
const FORBIDDEN: SectionDef = { id: 'forbidden', label: 'No access', icon: ShieldCheckIcon, group: 'Management', render: () => <ErrorMessage code={403}><BackLink href={`#${SECTIONS[0].id}`}>{t('Back to the panel')}</BackLink></ErrorMessage> };

// 'Monitoring' is also an announcement stage («زیر نظر»); the nav group means «پایش».
const navGroup = (group: string) => (isFa && group === 'Monitoring' ? 'پایش' : t(group));
const WIDE = new Set(['services', 'groups', 'nodes', 'agents', 'incidents', 'maintenance', 'tester', 'notifications', 'templates']);
const sectionFromHash = () => ALL_SECTIONS.find((s) => `#${s.id}` === location.hash.split('/')[0])?.id ?? SECTIONS[0].id;

let audio: AudioContext | undefined;
// Browsers only allow sound after a click on the page, so the context is unlocked on the first one.
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => { audio ??= new AudioContext(); void audio.resume(); }, { once: true });

/** Two short tones for an outage, one for anything else. */
function beep(urgent: boolean) {
  if (!audio) return;
  const tones = urgent ? [880, 660] : [660];
  tones.forEach((freq, i) => {
    const at = audio!.currentTime + i * 0.22;
    const osc = audio!.createOscillator();
    const gain = audio!.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    osc.connect(gain).connect(audio!.destination);
    osc.start(at);
    osc.stop(at + 0.21);
  });
}

export function AdminApp() {
  const toast = useToast();
  const [active, setActive] = useState(sectionFromHash);
  const update = useUpdate(active === 'updates');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem('mf-sidebar') !== 'closed');

  useEffect(() => {
    const onHash = () => setActive(sectionFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const reload = useCallback(async () => {
    try {
      setSettings(await api<Settings>('/api/admin/settings'));
    } catch (err: any) {
      if (err?.status === 401) location.href = `${boot.adminPath}/login`;
      else toast.error(errorMessage(err));
    }
  }, [toast]);

  useEffect(() => {
    reload();
  }, [reload]);

  // An alert pushed while the panel is open beeps here too: macOS often shows browser pushes silently.
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => { if (e.data?.type === 'mf-push') beep(Boolean(e.data.urgent)); };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, []);

  // Only real use keeps the session: a tab that is just open does not.
  useEffect(() => {
    const used = () => void keepSession();
    used();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, used, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, used));
  }, []);

  // Tab title names the open section first, so it stays readable when the tab is narrow.
  useEffect(() => {
    const brand = (settings && ((isFa && settings.brandNameFa?.trim()) || settings.brandName)) || 'MonitorFlare';
    const section = SECTIONS.find((s) => s.id === active) ?? FORBIDDEN;
    document.title = `${t(section.label)} · ${brand}`;
  }, [settings, active]);

  useEffect(() => {
    // The server sets the icon of every page; this only shows a new one right after it is saved.
    const link = document.querySelector<HTMLLinkElement>('link[rel=icon]');
    if (link && settings) link.href = settings.faviconUrl || settings.brandLogoUrl || '/favicon.ico';
  }, [settings?.faviconUrl, settings?.brandLogoUrl]);

  const save = useCallback(
    async (patch: Partial<Settings>, successMessage = t('Settings saved')) => {
      try {
        const res = await api<{ settings: Settings }>('/api/admin/settings', { method: 'PUT', json: patch });
        setSettings(res.settings);
        toast.success(successMessage);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      }
    },
    [toast],
  );

  const logout = () => {
    document.cookie = 'auth=;path=/;max-age=0';
    location.href = `${boot.adminPath}/login`;
  };

  if (settings) rememberBrand(settings);
  const brand = settings ?? cachedBrand();
  const current = SECTIONS.find((s) => s.id === active) ?? FORBIDDEN;
  const readOnly = Boolean(current.area && !canEdit(current.area));
  const groups = [...new Set(SECTIONS.map((s) => s.group))];

  return (
    <Sidebar.Provider collapsible="icon" peekable={false} side={isFa ? "right" : "left"} className="mf-admin h-svh bg-kumo-base"
      // Stays the way you left it: a collapsed sidebar stays collapsed across refreshes and never opens on hover.
      open={sidebarOpen} onOpenChange={(open: boolean) => { setSidebarOpen(open); localStorage.setItem('mf-sidebar', open ? 'open' : 'closed'); }}>
      <Sidebar>
        <Sidebar.Header>
          <a href="/" aria-label={t('View status page')} title={t('View status page')} className="mf-sidebar-brand flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-kumo-default no-underline">
            {!brand ? <span className="size-5 shrink-0" /> : brand.brandLogoUrl ? (
              <img src={brand.brandLogoUrl} alt="" className="size-6 shrink-0 rounded-md object-contain" />
            ) : (
              <PulseIcon size={20} className="shrink-0 text-kumo-default" style={brand.brandColor && brand.brandColor.toLowerCase() !== '#6366f1' ? { color: brand.brandColor } : undefined} />
            )}
            <span className="truncate text-[15px] font-semibold">{brand?.brandName ?? ''}</span>
          </a>
        </Sidebar.Header>
        <Sidebar.Content>
          {groups.map((group) => (
            <Sidebar.Group key={group}>
              <Sidebar.GroupLabel>{navGroup(group)}</Sidebar.GroupLabel>
              <Sidebar.Menu>
                {SECTIONS.filter((s) => s.group === group).map((s) => (
                  <Sidebar.MenuButton key={s.id} icon={s.icon} tooltip={t(s.label)} active={s.id === active} href={`#${s.id}`}>
                    {t(s.label)}
                  </Sidebar.MenuButton>
                ))}
              </Sidebar.Menu>
            </Sidebar.Group>
          ))}
        </Sidebar.Content>
        {/* Kumo's footer is one 48px row, so it holds a single item; sign-out lives in the header. */}
        <Sidebar.Footer>
          <Sidebar.Menu>
            <Sidebar.MenuButton icon={ArrowSquareOutIcon} tooltip={t('View status page')} href={settings?.baseUrl || "/"} target="_blank">
              {t('View status page')}
            </Sidebar.MenuButton>
          </Sidebar.Menu>
        </Sidebar.Footer>
      </Sidebar>

      {/* relative: visually hidden inputs are absolute, and would make the whole window scroll. */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-kumo-line bg-kumo-base/80 px-4 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Sidebar.Trigger />
            <span aria-hidden className="mx-1 h-4 w-px bg-kumo-line" />
            <span className="text-kumo-subtle max-sm:hidden">{navGroup(current.group)}</span>
            <span aria-hidden className="text-kumo-line max-sm:hidden">/</span>
            <span className="truncate font-medium">{t(current.label)}</span>
          </div>
          <div className="flex items-center gap-1">
            <LangButton />
            <ThemeButton />
            <span aria-hidden className="mx-1.5 h-4 w-px bg-kumo-line" />
            <AccountMenu active={active === 'profile'} onSignOut={logout} />
          </div>
        </header>
        {/* List pages grow with the window (e.g. when the sidebar collapses); forms keep a readable width. */}
        <main className={`mx-auto w-full flex-1 px-4 py-8 md:px-8 md:py-10 ${WIDE.has(current.id) ? 'max-w-[1536px]' : 'max-w-4xl'}`}>
          {settings && readOnly && <Banner className="mb-6" size="sm" description={t('You can look at this section, but your access level does not allow changes.')} />}
          {settings ? (
            // A disabled fieldset turns off every button and field inside it; the server refuses the change as well.
            <fieldset disabled={readOnly} className="contents">{current.render({ settings, save, reload, update })}</fieldset>
          ) : (
            <div className="flex justify-center py-20"><Loader /></div>
          )}
        </main>
      </div>
    </Sidebar.Provider>
  );
}
