export interface Env {
  DB: D1Database;
  CF_API_TOKEN?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_BACKUP_CHAT_ID?: string;
  CORS_PROXY_URL?: string;
}

export type CheckType = 'direct' | 'tcp' | 'globalping' | 'heartbeat' | 'dns' | 'node';
export type GlobalpingType = 'http' | 'ping';

export interface Service {
  id: string;
  name: string;
  url: string;
  method: string;
  timeout: number;
  expectedStatus: number;
  checkType: CheckType;
  globalpingType?: GlobalpingType;
  checkRegions: string[] | null;
  showUrl: boolean;
  headers?: Record<string, string> | string | null;
  keyword?: string | null;
  groupName?: string | null;
  sslCheck?: boolean;
  heartbeatToken?: string | null;
  heartbeatInterval?: number | null;
  maxRetries?: number;
  consecutiveFails?: number;
  lastCheckedAt?: Date | null;
  paused?: boolean;
  lastStatus?: 'healthy' | 'unhealthy' | 'maintenance' | null;
  createdAt: Date;
}

export interface CreateServiceDTO {
  name: string;
  url: string;
  method?: string;
  timeout?: number;
  expectedStatus?: number;
  checkType?: CheckType;
  globalpingType?: GlobalpingType;
  checkRegions?: string[] | string | null;
  showUrl?: boolean;
  headers?: Record<string, string> | string | null;
  keyword?: string | null;
  groupName?: string | null;
  sslCheck?: boolean;
  heartbeatToken?: string | null;
  heartbeatInterval?: number | null;
  maxRetries?: number;
  consecutiveFails?: number;
}

export interface HealthCheck {
  id: string;
  serviceId: string;
  status: 'healthy' | 'unhealthy';
  responseTime: number;
  statusCode?: number | null; 
  error?: string | null;
  region?: string | null;
  timestamp: Date;
}

export interface Notification {
  id: string;
  type: 'telegram' | 'slack' | 'discord' | 'webhook' | 'webpush';
  enabled: boolean;
  config: Record<string, any>;
  createdAt: Date;
}

export interface TelegramConfig {
  botToken?: string;
  chatId?: string;
  backupChatId?: string;
}

export interface SlackConfig {
  webhookUrl: string;
}

export interface DiscordConfig {
  webhookUrl: string;
}

export interface CustomWebhookConfig {
  webhookUrl: string;
  secretHeader?: string;
}

export interface Incident {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  isActive: boolean;
  startAt: Date;
  endAt?: Date | null;
  createdAt: Date;
}

export interface CreateIncidentDTO {
  title: string;
  message: string;
  severity?: 'info' | 'warning' | 'critical';
  isActive?: boolean;
  startAt?: string | Date;
  endAt?: string | Date | null;
}

export interface SystemSettings {
  brandName: string;
  /** Optional Persian name, shown when the page is in Persian. */
  brandNameFa?: string;
  brandLogoUrl: string;
  brandColor: string;
  faviconUrl?: string;
  serviceAppearance?: Record<string, { logo?: string; country?: string }>;
  downTemplate: string;
  recoveryTemplate: string;
  checkInterval: number;
  /** Cloudflare Workers plan; sets how many requests one cron run may make. */
  workersPlan: 'free' | 'paid';
  autoBackupTelegram: boolean;
  autoBackupIntervalDays: number;
  autoBackupBotToken?: string;
  autoBackupChatId?: string;
  lastBackupAt?: string | null;
  customCss?: string;
  customJs?: string;
  totpEnabled?: boolean;
  totpSecret?: string;
  // Stored in DB (not wrangler.toml)
  adminUsername?: string;
  adminPasswordHash?: string;
  adminPanelPath?: string;
  /** Hours an unused sign-in lasts. */
  sessionHours?: number;
  baseUrl?: string;
  serviceGroups?: string[];
  groupParents?: Record<string, string>;
  serviceOrder?: string[];
  cfApiToken?: string;
  cfAccountId?: string;
  cfWorkerName?: string;
  corsProxyUrl?: string;
  autoUpdateGithub?: boolean;
  /** Minutes between "still down" reminders; 0 turns them off. */
  reminderMinutes?: number;
  /** Alert only when two more checks, 20 seconds apart, fail as well. */
  confirmDown?: boolean;
  /** Language of what is added to the alert text; the panel saves its own. */
  alertLang?: 'fa' | 'en';
  /** A sign-in button on the public pages; it tells every visitor where the panel is. */
  showLogin?: boolean;
  globalpingToken?: string;
  /** HTTP status of Globalping's last refusal, '0' without an answer, '' when it works. Written by the cron. */
  globalpingError?: string;
  /** Integration ids each service alerts; a service without an entry alerts all of them. */
  alertTargets?: Record<string, string[]>;
}
