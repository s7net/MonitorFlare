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
