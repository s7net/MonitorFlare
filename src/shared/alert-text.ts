import type { AlertCard } from '../modules/notifications/providers/telegram';

export type AlertLang = 'fa' | 'en';

/** The ready-made alert messages. The panel offers the ones in its own language. */
export const ALERT_TEMPLATES: Record<AlertLang, { down: string; recovery: string }> = {
  fa: {
    down: `🔴 *سرویس {{service_name}} قطع شد*

🌐 *آدرس:* \`{{service_url}}\`
📊 *کد پاسخ:* \`{{status_code}}\`
⏱ *زمان پاسخ:* \`{{response_time}}\` میلی‌ثانیه
🔎 *نوع بررسی:* \`{{check_type}}\` \`{{region}}\`
❌ *خطا:* \`{{error}}\`
🕐 *زمان:* {{time}}`,
    recovery: `🟢 *سرویس {{service_name}} دوباره در دسترس است*

🌐 *آدرس:* \`{{service_url}}\`
📊 *کد پاسخ:* \`{{status_code}}\`
⏱ *زمان پاسخ:* \`{{response_time}}\` میلی‌ثانیه
🕐 *زمان:* {{time}}`,
  },
  en: {
    down: `⚠️ *SERVICE DOWN ALERT*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
📊 *Details:* Status: \`{{status_code}}\` | Latency: \`{{response_time}}ms\` | Check: \`{{check_type}}\` \`{{region}}\`
❌ *Error:* \`{{error}}\`
🕐 *Time:* \`{{time}}\``,
    recovery: `✅ *SERVICE RECOVERY ALERT*

🏷️ *Service:* \`{{service_name}}\`
🌐 *Endpoint:* \`{{service_url}}\`
📊 *Details:* Status: \`{{status_code}}\` | Latency: \`{{response_time}}ms\`
🕐 *Time:* \`{{time}}\``,
  },
};

/** Nobody changed this text, in either language. */
export const isReadyMade = (template: string) =>
  Object.values(ALERT_TEMPLATES).some((t) => [t.down, t.recovery].includes(template.replace(/\r\n/g, '\n').trim()));

export function faDuration(minutes: number): string {
  const fa = (n: number) => n.toLocaleString('fa-IR');
  const parts = [[Math.floor(minutes / 1440), 'روز'], [Math.floor(minutes / 60) % 24, 'ساعت'], [minutes % 60, 'دقیقه']] as const;
  return parts.filter(([n]) => n > 0).map(([n, unit]) => `${fa(n)} ${unit}`).join(' و ') || 'کمتر از یک دقیقه';
}

function enDuration(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ');
}

/** What a reminder says about an outage that goes on: `title` with Markdown above the message, `plain` with the error. */
export function stillDown(lang: AlertLang, minutes: number): { title: string; plain: string } {
  return lang === 'en'
    ? { title: `🔁 *STILL DOWN* for ${enDuration(minutes)}`, plain: `Still down for ${enDuration(minutes)}.` }
    : { title: `🔁 *هنوز قطع است* (${faDuration(minutes)})`, plain: `${faDuration(minutes)} است که قطع است.` };
}

/** What a template may hold. Anything else between {{ }} is sent as it is written. */
export const ALERT_VARIABLES = ['service_name', 'service_url', 'status_code', 'response_time', 'error', 'check_type', 'region', 'time'] as const;
export type AlertVariable = (typeof ALERT_VARIABLES)[number];

export type AlertKind = 'down' | 'recovery';
export interface AlertDetails { responseTime: number; statusCode?: number; error?: string; region?: string }
interface AlertService { name: string; url: string; showUrl?: boolean | null; checkType: string }
interface AlertOptions {
  lang: AlertLang;
  brand: string;
  /** Set on a reminder: how long the service has been down. */
  minutesDown?: number;
  /** How long the outage has lasted so far, 0 when it only starts now. */
  wasDown?: number;
  /** The certificate notice, which has a card of its own. */
  ssl?: boolean;
}

/** The text of an alert and, for a ready-made template, its Telegram card. The panel's preview is made here too. */
export function composeAlert(kind: AlertKind, service: AlertService, details: AlertDetails, template: string, { lang, brand, minutesDown, wasDown = 0, ssl }: AlertOptions) {
  const en = lang === 'en';
  const reminder = minutesDown === undefined ? undefined : stillDown(lang, minutesDown);
  const values: Record<AlertVariable, string> = {
    service_name: service.name,
    service_url: service.showUrl ? service.url : en ? 'Hidden' : 'پنهان',
    time: new Date().toLocaleString(en ? 'en-US' : 'fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'medium' }),
    status_code: String(details.statusCode || (kind === 'down' ? (en ? 'Failed' : 'بدون پاسخ') : 200)),
    error: details.error || 'N/A',
    response_time: String(details.responseTime),
    check_type: service.checkType.toUpperCase(),
    region: details.region || 'Direct',
  };
  const text = (reminder ? `${reminder.title}\n\n` : '')
    + template.replace(/{{\s*(\w+)\s*}}/g, (all, name: string) => (Object.hasOwn(values, name) ? values[name as AlertVariable] : all));

  // Someone's own template is sent as they wrote it; the built-in ones become a Telegram card.
  const card: AlertCard | undefined = ssl || isReadyMade(template) ? {
    title: ssl ? `🔒 گواهی ${service.name} رو به پایان است`
      : kind === 'recovery' ? `🟢 ${service.name} دوباره در دسترس است`
      : wasDown ? `🔁 ${service.name} هنوز قطع است (${faDuration(wasDown)})` : `🔴 ${service.name} قطع شد`,
    error: kind === 'recovery' ? (wasDown ? `${faDuration(wasDown)} قطع بود.` : undefined) : details.error,
    url: service.showUrl ? service.url : undefined,
    statusCode: details.statusCode,
    responseTime: details.responseTime,
    checkType: ssl ? undefined : service.checkType.toUpperCase(),
    region: details.region,
    brand,
  } : undefined;
  return { text, card, reminder, values };
}

/** The outage of the test messages and of the panel's preview. */
export function sampleAlert(kind: AlertKind, template: string, lang: AlertLang, brand: string) {
  const service = { name: lang === 'en' ? 'Test service' : 'سرویس آزمایشی', url: 'https://example.com', showUrl: true, checkType: 'direct' };
  return kind === 'down'
    ? composeAlert(kind, service, { responseTime: 150, statusCode: 500, error: 'HTTP 500' }, template, { lang, brand })
    : composeAlert(kind, service, { responseTime: 120, statusCode: 200 }, template, { lang, brand, wasDown: 5 });
}

export interface MarkdownPart { text: string; as?: 'bold' | 'italic' | 'code' | 'pre' | 'link'; url?: string }

/**
 * Telegram's first Markdown, the one alerts are sent with: marks do not nest, and one left open makes
 * Telegram refuse the format. Undefined then, and the message goes out as plain text.
 */
export function telegramMarkdown(text: string): MarkdownPart[] | undefined {
  const parts: MarkdownPart[] = [];
  let plain = '';
  const flush = () => { if (plain) parts.push({ text: plain }); plain = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && '_*`['.includes(text[i + 1] || ' ')) { plain += text[++i]; continue; }
    if (!'_*`['.includes(c)) { plain += c; continue; }
    const open = text.startsWith('```', i) ? '```' : c;
    const close = c === '[' ? ']' : open;
    const end = text.indexOf(close, i + open.length);
    if (end < 0) return undefined;
    const inner = text.slice(i + open.length, end);
    i = end + close.length - 1;
    let url = '';
    if (c === '[') {
      const last = text[i + 1] === '(' ? text.indexOf(')', i) : -1;
      if (last > 0) { url = text.slice(i + 2, last); i = last; }
      if (!url) { plain += inner; continue; }
    }
    flush();
    if (inner) parts.push({ text: inner, as: c === '[' ? 'link' : c === '*' ? 'bold' : c === '_' ? 'italic' : open === '```' ? 'pre' : 'code', ...(url && { url }) });
  }
  flush();
  return parts;
}
