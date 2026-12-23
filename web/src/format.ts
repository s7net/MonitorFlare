import { isFa } from './i18n';

export const locale = isFa ? 'fa-IR' : 'en-US';
export const num = (n: number) => n.toLocaleString(locale);
export const ms = (n: number) => isFa ? `${num(n)} میلی‌ثانیه` : `${n} ms`;
export const percent = (n: number) => isFa ? `${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}٪` : `${n.toFixed(2)}%`;
const UNITS = { s: 'ثانیه', m: 'دقیقه', h: 'ساعت', d: 'روز' };
export const phrases = isFa ? {
  servicesDown: (down: number, total: number) => `${num(down)} از ${num(total)} سرویس قطع است`,
  lastChecked: (ago: string) => `آخرین چک ${ago}`,
  peak: (value: number) => `بیشینه ${ms(value)}`,
  range: (from: string, to: string) => `${from} تا ${to}`,
  ago: (amount: number, unit: 's' | 'm' | 'h' | 'd') => `${num(amount)} ${UNITS[unit]} پیش`,
  services: (n: number) => `${num(n)} سرویس`,
  down: (n: number) => `${num(n)} قطع`,
  hoursAgo: (n: number) => `${num(n)} ساعت پیش`,
  daysAgo: (n: number) => `${num(n)} روز پیش`,
  failedOf: (failed: number, total: number) => `${num(failed)} از ${num(total)} چک ناموفق`,
  minutes: (n: number) => `${num(n)} دقیقه`,
  hoursMinutes: (h: number, m: number) => m ? `${num(h)} ساعت و ${num(m)} دقیقه` : `${num(h)} ساعت`,
} : {
  servicesDown: (down: number, total: number) => `${down} of ${total} ${total === 1 ? 'service' : 'services'} down`,
  lastChecked: (ago: string) => `Last checked ${ago}`,
  peak: (value: number) => `Peak ${value} ms`,
  range: (from: string, to: string) => `${from} – ${to}`,
  ago: (amount: number, unit: 's' | 'm' | 'h' | 'd') => `${amount}${unit} ago`,
  services: (n: number) => `${num(n)} ${n === 1 ? 'service' : 'services'}`,
  down: (n: number) => `${num(n)} down`,
  hoursAgo: (n: number) => `${n} hours ago`,
  daysAgo: (n: number) => `${n} days ago`,
  failedOf: (failed: number, total: number) => `${num(failed)} of ${num(total)} checks failed`,
  minutes: (n: number) => `${n} min`,
  hoursMinutes: (h: number, m: number) => m ? `${h} h ${m} min` : `${h} h`,
};
