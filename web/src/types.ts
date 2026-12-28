export type CheckType = 'direct' | 'tcp' | 'globalping' | 'heartbeat' | 'dns' | 'node';

export interface Service {
  id: string;
  name: string;
  url: string;
  displayUrl?: string;
  method: string;
  timeout: number;
  expectedStatus: number;
  checkType: CheckType;
  globalpingType?: 'http' | 'ping';
  checkRegions: string[] | null;
  showUrl: boolean;
  headers?: Record<string, string> | string | null;
  keyword?: string | null;
  groupName?: string | null;
  groupPath?: string[];
  sslCheck?: boolean;
  heartbeatToken?: string | null;
  heartbeatInterval?: number | null;
  maxRetries?: number;
  consecutiveFails?: number;
  lastCheckedAt?: string | null;
  /** Admin only, while the service is down. */
  downSince?: string;
  paused?: boolean;
  lastStatus?: 'healthy' | 'unhealthy' | 'maintenance' | null;
  uptime?: number;
  latency?: number | null;
  createdAt: string;
}

export interface HealthCheck {
  id: string;
  serviceId: string;
  status: 'healthy' | 'unhealthy';
  responseTime: number;
  statusCode?: number | null;
  error?: string | null;
  region?: string | null;
  timestamp: string;
}

/** One quarter-hour of checks; avg is the mean response of the healthy ones. */
export interface CheckSlot {
  time: number;
  total: number;
  healthy: number;
  avg: number | null;
}

export interface CheckHistory {
  slots: CheckSlot[];
  failures: HealthCheck[];
}

export interface Incident {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  isActive: boolean;
  startAt: string;
  endAt?: string | null;
  createdAt: string;
  /** The newest update's stage; the card takes its color. */
  status: IncidentStage;
  updates: IncidentUpdate[];
  /** Services the incident affects. */
  affected?: { id: string; name: string }[];
}

export type IncidentStage = 'outage' | 'disrupted' | 'degraded' | 'investigating' | 'identified' | 'fixing' | 'partial' | 'monitoring' | 'maintenance' | 'resolved';

export interface IncidentUpdate {
  id: string;
  status: IncidentStage;
  message: string;
  createdAt: string;
}

export interface Notification {
  id: string;
  type: 'telegram' | 'slack' | 'discord' | 'webhook' | 'webpush';
  enabled: boolean;
  config: Record<string, string>;
  /** How many services do not alert it. */
  skippedBy?: number;
  createdAt: string;
}

export interface PublicSettings {
  brandName: string;
  brandNameFa?: string;
  brandLogoUrl: string;
  brandColor: string;
  faviconUrl?: string;
  serviceAppearance?: Record<string, { logo?: string; country?: string }>;
  checkInterval: number;
  workersPlan: 'free' | 'paid';
  customCss?: string;
  customJs?: string;
}

export interface Settings extends PublicSettings {
  downTemplate: string;
  recoveryTemplate: string;
  autoBackupTelegram: boolean;
  autoBackupIntervalDays: number;
  /** Write only; the server answers with autoBackupBotTokenEnd. */
  autoBackupBotToken?: string;
  autoBackupBotTokenEnd?: string;
  autoBackupChatId?: string;
  lastBackupAt?: string | null;
  totpEnabled?: boolean;
  hasWorkerToken?: boolean;
  /** Write only; the server answers with cfApiTokenEnd. */
  cfApiToken?: string;
  cfApiTokenEnd?: string;
  cfAccountId?: string;
  baseUrl?: string;
  serviceGroups?: string[];
  groupParents?: Record<string, string>;
  cfWorkerName?: string;
  corsProxyUrl?: string;
  reminderMinutes?: number;
  confirmDown?: boolean;
  alertLang?: 'fa' | 'en';
  showLogin?: boolean;
  /** Hours an unused sign-in lasts. */
  sessionHours?: number;
  /** Write only; the server answers with globalpingTokenEnd. */
  globalpingToken?: string;
  globalpingTokenEnd?: string;
  /** HTTP status of Globalping's last refusal, '0' without an answer, '' when it works. */
  globalpingError?: string;
  /** Integration ids each service alerts; no entry means all of them. */
  alertTargets?: Record<string, string[]>;
  autoUpdateGithub?: boolean;
}

export interface MaintenanceWindow {
  id: string;
  title: string;
  message: string;
  startAt: string;
  endAt: string;
  /** Empty means every service. */
  serviceIds: string[];
}

export interface SslStatus {
  expiresAt?: string;
  issuer?: string;
  error?: string;
  checkedAt: string;
}
