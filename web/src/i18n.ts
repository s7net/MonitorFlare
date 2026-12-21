import { boot } from './api';

// Public pages only (status and service). The admin panel stays in English.
// Default is the admin's setting; a visitor's own choice (header button) overrides it.
const isPublic = boot.view === 'status' || boot.view === 'service';
const saved = isPublic ? localStorage.getItem('lang') : null;
export const lang: 'en' | 'fa' = !isPublic ? 'en' : saved === 'fa' || saved === 'en' ? saved : boot.lang === 'fa' ? 'fa' : 'en';
export const locale = lang === 'fa' ? 'fa-IR' : undefined;

if (isPublic) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  if (lang === 'fa' && !document.querySelector('link[href*="vazirmatn"]')) {
    const font = document.createElement('link');
    font.rel = 'stylesheet';
    font.href = 'https://cdn.jsdelivr.net/npm/vazirmatn@33.0.3/Vazirmatn-font-face.css';
    document.head.appendChild(font);
  }
}

export function switchLang() {
  localStorage.setItem('lang', lang === 'fa' ? 'en' : 'fa');
  location.reload();
}

const FA: Record<string, string> = {
  Status: 'وضعیت',
  Services: 'سرویس‌ها',
  Operational: 'فعال',
  Down: 'از دسترس خارج',
  Maintenance: 'در حال تعمیر',
  Pending: 'در انتظار',
  'All systems operational': 'همه سرویس‌ها فعال هستند',
  'No services yet': 'هنوز سرویسی اضافه نشده',
  'Services added in the admin panel will appear here.': 'سرویس‌هایی که در پنل مدیریت اضافه شوند اینجا نمایش داده می‌شوند.',
  'Powered by MonitorFlare on Cloudflare Workers': 'قدرت گرفته از MonitorFlare روی Cloudflare Workers',
  'All services': 'همه سرویس‌ها',
  'Service not found': 'سرویس پیدا نشد',
  'It may have been removed.': 'ممکن است حذف شده باشد.',
  Uptime: 'دسترس‌پذیری',
  'Average response': 'میانگین پاسخ',
  'Checks recorded': 'تعداد بررسی‌ها',
  'Failed checks': 'بررسی‌های ناموفق',
  'Recent checks': 'بررسی‌های اخیر',
  'Response time': 'زمان پاسخ',
  'Recent failures': 'خطاهای اخیر',
  'No failed checks in the recorded history.': 'در تاریخچه ثبت‌شده خطایی وجود ندارد.',
  Time: 'زمان',
  'Status code': 'کد وضعیت',
  Response: 'پاسخ',
  Region: 'منطقه',
  Error: 'خطا',
  'Not enough checks yet to draw a chart.': 'هنوز بررسی کافی برای رسم نمودار ثبت نشده.',
  'Scheduled maintenance': 'تعمیرات زمان‌بندی‌شده',
  'Maintenance in progress': 'در حال تعمیرات',
  never: 'هرگز',
  Never: 'هرگز',
  'just now': 'همین الان',
  healthy: 'سالم',
  unhealthy: 'ناموفق',
};

export function t(text: string): string {
  return lang === 'fa' ? (FA[text] ?? text) : text;
}

export const num = (n: number, digits = 0) =>
  n.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const ms = (n: number) => (lang === 'fa' ? `${num(n)} میلی‌ثانیه` : `${n} ms`);

export const percent = (n: number) => (lang === 'fa' ? `٪${num(n, 2)}` : `${n.toFixed(2)}%`);

/** Sentences with numbers, per language. */
export const phrases = {
  servicesDown: (down: number, total: number) =>
    lang === 'fa' ? `${num(down)} از ${num(total)} سرویس از دسترس خارج است` : `${down} of ${total} services are down`,
  updated: (ago: string) =>
    lang === 'fa' ? `به‌روزرسانی ${ago} · هر ۲۰ ثانیه تازه می‌شود` : `Updated ${ago} · refreshes every 20 seconds`,
  uptime: (value: number) => (lang === 'fa' ? `${percent(value)} دسترس‌پذیری` : `${value.toFixed(2)}% uptime`),
  lastChecked: (ago: string) => (lang === 'fa' ? `آخرین بررسی ${ago}` : `Last checked ${ago}`),
  peak: (value: number) => (lang === 'fa' ? `بیشینه ${ms(value)}` : `Peak ${value} ms`),
  range: (from: string, to: string) => (lang === 'fa' ? `از ${from} تا ${to}` : `${from} – ${to}`),
  ago: (amount: number, unit: 's' | 'm' | 'h' | 'd') => {
    if (lang !== 'fa') return `${amount}${unit} ago`;
    const units = { s: 'ثانیه', m: 'دقیقه', h: 'ساعت', d: 'روز' };
    return `${num(amount)} ${units[unit]} پیش`;
  },
};
