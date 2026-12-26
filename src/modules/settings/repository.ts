import { notLike, and } from 'drizzle-orm';
import type { Database } from '@/shared/database';
import { settings } from '@/shared/database/schema';
import type { SystemSettings } from '@/shared/types';
import { cleanSessionHours } from '@/shared/session';

function parseStringList(raw?: string): string[] {
  try {
    const groups = JSON.parse(raw || '[]');
    return Array.isArray(groups) ? groups.filter(g => typeof g === 'string' && g.trim()) : [];
  } catch { return []; }
}

function parseParents(raw?: string): Record<string, string> {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(raw || '{}')).filter(([, value]) => typeof value === 'string')) as Record<string, string>;
  } catch { return {}; }
}

function parseAppearance(raw?: string): SystemSettings['serviceAppearance'] {
  try { return JSON.parse(raw || '{}') ?? {}; } catch { return {}; }
}

function parseTargets(raw?: string): Record<string, string[]> {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(raw || '{}') ?? {}).filter(([, ids]) => Array.isArray(ids))) as Record<string, string[]>;
  } catch { return {}; }
}

export const DEFAULT_SETTINGS: SystemSettings = {
  brandName: 'MonitorFlare',
  brandLogoUrl: '',
  brandColor: '#6366f1',
  downTemplate: `⚠️ *SERVICE DOWN ALERT*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
📊 *Details:* Status: \`{{status_code}}\` | Latency: \`{{response_time}}ms\` | Check: \`{{check_type}}\` \`{{region}}\`
❌ *Error:* \`{{error}}\`
🕐 *Time:* \`{{time}}\``,

  recoveryTemplate: `✅ *SERVICE RECOVERY ALERT*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
📊 *Details:* Status: \`{{status_code}}\` | Latency: \`{{response_time}}ms\`
🕐 *Time:* \`{{time}}\``,

  checkInterval: 1,
  confirmDown: true,
  workersPlan: 'free',
  autoBackupTelegram: false,
  autoBackupIntervalDays: 1,
  autoBackupBotToken: '',
  autoBackupChatId: '',
  lastBackupAt: null,
  customCss: '',
  customJs: '',
  totpEnabled: false,
  totpSecret: '',
  adminUsername: 'admin',
  adminPasswordHash: '',
  adminPanelPath: '/manage-x7k9',
  baseUrl: '',
};

export class SettingsRepository {
  constructor(private db: Database) {}

  /** Falls back to the defaults, so pages and checks keep working while D1 has a problem. */
  async getAllSettings(): Promise<SystemSettings> {
    return this.readSettings().catch(() => DEFAULT_SETTINGS);
  }

  /** Throws when D1 fails. Signing in needs this one: the defaults say two-step sign-in is off. */
  async readSettings(): Promise<SystemSettings> {
    const rows = await this.db.select().from(settings).where(and(
      notLike(settings.key, 'passkey:%'), notLike(settings.key, 'second-step:%'), notLike(settings.key, 'cache:%'),
      notLike(settings.key, 'login-fail:%'), notLike(settings.key, 'avatar:%'),
    ));
    const map = new Map(rows.map(r => [r.key, r.value]));

    return {
      brandName: map.get('brand_name') ?? DEFAULT_SETTINGS.brandName,
      brandNameFa: map.get('brand_name_fa') || '',
      brandLogoUrl: map.get('brand_logo_url') ?? DEFAULT_SETTINGS.brandLogoUrl,
      faviconUrl: map.get('favicon_url') || '',
      serviceAppearance: parseAppearance(map.get('service_appearance')),
      brandColor: map.get('brand_color') ?? DEFAULT_SETTINGS.brandColor,
      downTemplate: map.get('down_template') || DEFAULT_SETTINGS.downTemplate,
      recoveryTemplate: map.get('recovery_template') || DEFAULT_SETTINGS.recoveryTemplate,
      checkInterval: parseInt(map.get('check_interval') || '1', 10) || 1,
      confirmDown: map.get('confirm_down') !== 'false',
      showLogin: map.get('show_login') === 'true',
      workersPlan: map.get('workers_plan') === 'paid' ? 'paid' : 'free',
      autoBackupTelegram: map.get('auto_backup_telegram') === 'true' || map.get('auto_backup_telegram') === '1',
      autoBackupIntervalDays: parseFloat(map.get('auto_backup_interval_days') || '1'),
      autoBackupBotToken: map.get('auto_backup_bot_token') || '',
      autoBackupChatId: map.get('auto_backup_chat_id') || '',
      lastBackupAt: map.get('last_backup_at') || null,
      customCss: map.get('custom_css') || '',
      customJs: map.get('custom_js') || '',
      totpEnabled: map.get('totp_enabled') === 'true' || map.get('totp_enabled') === '1',
      totpSecret: map.get('totp_secret') || '',
      adminUsername: map.get('admin_username') || DEFAULT_SETTINGS.adminUsername,
      adminPasswordHash: map.get('admin_password_hash') || '',
      adminPanelPath: map.get('admin_panel_path') || DEFAULT_SETTINGS.adminPanelPath,
      serviceGroups: parseStringList(map.get('service_groups')),
      groupParents: parseParents(map.get('group_parents')),
      serviceOrder: parseStringList(map.get('service_order')),
      sessionHours: cleanSessionHours(map.get('session_hours')),
      baseUrl: map.get('base_url') || DEFAULT_SETTINGS.baseUrl,
      cfApiToken: map.get('cf_api_token') || '',
      cfAccountId: map.get('cf_account_id') || '',
      cfWorkerName: map.get('cf_worker_name') || '',
      autoUpdateGithub: map.get('auto_update_github') === 'true',
      globalpingToken: map.get('globalping_token') || '',
      globalpingError: map.get('globalping_error') || '',
      alertTargets: parseTargets(map.get('alert_targets')),
      reminderMinutes: parseInt(map.get('reminder_minutes') || '0', 10) || 0,
    };
  }

  async updateSettings(newSettings: Partial<SystemSettings>): Promise<SystemSettings> {
    const keyMap: Record<string, string> = {
      brandName: 'brand_name',
      brandNameFa: 'brand_name_fa',
      brandLogoUrl: 'brand_logo_url',
      brandColor: 'brand_color',
      faviconUrl: 'favicon_url',
      serviceAppearance: 'service_appearance',
      downTemplate: 'down_template',
      recoveryTemplate: 'recovery_template',
      checkInterval: 'check_interval',
      workersPlan: 'workers_plan',
      autoBackupTelegram: 'auto_backup_telegram',
      autoBackupIntervalDays: 'auto_backup_interval_days',
      autoBackupBotToken: 'auto_backup_bot_token',
      autoBackupChatId: 'auto_backup_chat_id',
      lastBackupAt: 'last_backup_at',
      customCss: 'custom_css',
      customJs: 'custom_js',
      totpEnabled: 'totp_enabled',
      totpSecret: 'totp_secret',
      adminUsername: 'admin_username',
      adminPasswordHash: 'admin_password_hash',
      adminPanelPath: 'admin_panel_path',
      serviceGroups: 'service_groups',
      groupParents: 'group_parents',
      serviceOrder: 'service_order',
      sessionHours: 'session_hours',
      baseUrl: 'base_url',
      cfApiToken: 'cf_api_token',
      cfAccountId: 'cf_account_id',
      cfWorkerName: 'cf_worker_name',
      corsProxyUrl: 'cors_proxy_url',
      autoUpdateGithub: 'auto_update_github',
      reminderMinutes: 'reminder_minutes',
      confirmDown: 'confirm_down',
      showLogin: 'show_login',
      globalpingToken: 'globalping_token',
      alertTargets: 'alert_targets',
    };

    for (const [prop, val] of Object.entries(newSettings)) {
      if (val !== undefined && keyMap[prop]) {
        const dbKey = keyMap[prop];
        const stringVal = ['serviceAppearance', 'serviceGroups', 'serviceOrder', 'groupParents', 'alertTargets'].includes(prop) ? JSON.stringify(val) : String(val);
        
        await this.db
          .insert(settings)
          .values({ key: dbKey, value: stringVal })
          .onConflictDoUpdate({
            target: settings.key,
            set: { value: stringVal },
          });
      }
    }

    return this.getAllSettings();
  }
}
