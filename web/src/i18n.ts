import { FA_ADMIN } from './i18n-admin';

// Every page defaults to Persian; the choice is shared by the status page and the admin panel.
const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem('mf-lang');
export const lang: 'fa' | 'en' = saved === 'en' ? 'en' : 'fa';
export const isFa = lang === 'fa';

export function setLang(next: 'fa' | 'en') {
  localStorage.setItem('mf-lang', next);
  location.reload();
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = lang;
  document.documentElement.dir = isFa ? 'rtl' : 'ltr';
  // The server title says MonitorFlare; show the brand from the last visit until settings load.
  try {
    const b = JSON.parse(localStorage.getItem('mf-brand') || 'null');
    const name = (isFa && b?.brandNameFa?.trim()) || b?.brandName;
    if (name) document.title = document.title.replace('MonitorFlare', name);
  } catch { /* no cached brand */ }
  // Estedad everywhere (it has Latin glyphs too); one variable file covers every weight.
  const font = document.createElement('style');
  font.textContent = `@font-face { font-family: Estedad; font-weight: 100 900; font-display: swap;
    src: url('https://cdn.jsdelivr.net/gh/aminabedi68/Estedad@8.5/fonts/Estedad%5Bwght%5D.woff2') format('woff2'); }`;
  document.head.appendChild(font);
}

/** Persian for an English interface string; English (or anything missing) passes through. */
export const t = (text: string) => (isFa ? FA[text] ?? FA_ADMIN[text] ?? text : text);

/** Confirmation title for deleting a named item; the name is isolated so mixed scripts read right. */
export const confirmDelete = (name: string) => isFa ? `«\u2068${name}\u2069» حذف شود؟` : `Delete “\u2068${name}\u2069”?`;

/** Translates the labels of a Select's items, keeping the keys. */
export const tItems = <K extends string>(items: Record<K, string>) =>
  Object.fromEntries(Object.entries<string>(items).map(([k, v]) => [k, t(v)])) as Record<K, string>;

const FA: Record<string, string> = {
  'Status': 'وضعیت',
  'Uptime': 'آپ‌تایم',
  'Announcements & alerts': 'اطلاعیه‌ها و هشدارها',
  'Maintenance in progress': 'تعمیرات در حال انجام',
  'Scheduled maintenance': 'تعمیرات برنامه‌ریزی‌شده',
  'Refresh failed': 'به‌روزرسانی انجام نشد',
  'Pinned': 'سنجاق‌شده',
  'History': 'تاریخچه',
  'No past announcements': 'اطلاعیه‌ای در تاریخچه نیست',
  'No services yet': 'هنوز سرویسی نیست',
  'Services added in the admin panel will appear here.': 'سرویس‌هایی که در پنل مدیریت اضافه شوند اینجا نمایش داده می‌شوند.',
  'All systems operational': 'همه سرویس‌ها فعال‌اند',
  'Service status': 'وضعیت سرویس‌ها',
  'Back to status': 'بازگشت به وضعیت',
  'Pending': 'در انتظار',
  'Maintenance': 'تعمیرات',
  'Operational': 'فعال',
  'Down': 'قطع',
  'Never': 'هرگز',
  'Not enough checks yet to draw a chart.': 'هنوز چک کافی برای رسم نمودار نیست.',
  'Response time chart': 'نمودار زمان پاسخ',
  'No downtime': 'بدون قطعی',
  'Brief': 'کوتاه',
  'Moderate': 'متوسط',
  'Long': 'طولانی',
  'Severe': 'شدید',
  'No data': 'بدون داده',
  'Hourly downtime': 'قطعی ساعتی',
  'Last seven days': 'هفت روز اخیر',
  'All services': 'همه سرویس‌ها',
  'Service not found': 'سرویس پیدا نشد',
  'It may have been removed.': 'ممکن است حذف شده باشد.',
  'Average response': 'میانگین پاسخ',
  'Checks, 24 hours': 'چک‌ها، ۲۴ ساعت',
  'Failed, 24 hours': 'ناموفق، ۲۴ ساعت',
  'Last 24 hours': '۲۴ ساعت اخیر',
  'Response time': 'زمان پاسخ',
  'Recent failures': 'خطاهای اخیر',
  'No failed checks in the recorded history.': 'در تاریخچه ثبت‌شده چک ناموفقی نیست.',
  'Time': 'زمان',
  'Status code': 'کد وضعیت',
  'Response': 'پاسخ',
  'Region': 'منطقه',
  'Error': 'خطا',
  'Connection lost': 'اتصال قطع شد',
  'Live': 'زنده',
  'Recent outages': 'اختلال‌های اخیر', 'No outages in the recorded history.': 'در بازه ثبت‌شده اختلالی نبوده است.', 'From': 'از', 'until now': 'تا این لحظه', 'to': 'تا',
  'You will get new announcements even with this page closed.': 'از این به بعد اطلاعیه‌های جدید حتی با بسته بودن این صفحه هم به شما اطلاع داده می‌شود.',
  'Get a notification for new announcements and status changes.': 'برای اطلاعیه‌های جدید و تغییر وضعیت سرویس‌ها اعلان بگیرید.',
  'Previous': 'قبلی', 'Next': 'بعدی', 'Pages': 'صفحه‌ها',
  'Updated': 'به‌روزشده', 'Last checked': 'آخرین بررسی',
  'Alerts enabled': 'هشدارها فعال شد',
  'Keep this page open for alerts.': 'برای دریافت هشدار این صفحه را باز نگه دارید.',
  'Disable alerts': 'غیرفعال کردن هشدارها',
  'Browser alerts': 'هشدار مرورگر',
  'Browser alerts unavailable': 'هشدار مرورگر در دسترس نیست',
  'Failed checks': 'چک‌های ناموفق',
  'Details for': 'جزئیات',
  'Address': 'آدرس',
  'Full history →': '← تاریخچه کامل',
  'Now': 'اکنون',
  'Services': 'سرویس‌ها',
  'Ungrouped': 'بدون گروه',
  'Search services': 'جستجوی سرویس‌ها',
  'No matching services': 'سرویسی پیدا نشد',
  'Minor issues': 'مشکل جزئی',
  'Partial outage': 'قطعی بخشی',
  'Major outage': 'قطعی کامل',
  'Disrupted': 'دچار اختلال',
  'Slow or unstable': 'کند یا ناپایدار',
  'Fix in progress': 'در حال رفع',
  'Under maintenance': 'در حال تعمیرات',
  'Investigating': 'در حال بررسی',
  'Identified': 'علت پیدا شد',
  'Monitoring': 'زیر نظر',
  'Partially resolved': 'بخشی برطرف شد',
  'Latest': 'آخرین',
  'Uptime, last 24 hours': 'آپتایم ۲۴ ساعت گذشته',
  'Resolved': 'برطرف شد',
  'Started': 'شروع',
  'Announcements': 'اطلاعیه‌ها',
  'Powered by': 'قدرت‌گرفته از',
  '24 hours': '۲۴ ساعت',
  '7 days': '۷ روز',
  '30 days': '۳۰ روز',
  'Affected services': 'سرویس‌های تحت تأثیر',
  'Affected': 'تحت تأثیر',
  'Posted': 'ثبت',
  'All announcements': 'همه اطلاعیه‌ها',
  'Page not found': 'صفحه پیدا نشد', 'No access': 'بدون دسترسی',
  'You do not have access to this page': 'به این صفحه دسترسی ندارید',
  'Your access level does not include it. The owner of the panel can change that.': 'سطح دسترسی شما این بخش را شامل نمی‌شود. مالک پنل می‌تواند آن را تغییر دهد.',
  'This page does not exist': 'این صفحه پیدا نشد',
  'The address may be mistyped, or the page was removed.': 'شاید آدرس اشتباه تایپ شده یا صفحه حذف شده باشد.',
  'Announcement not found': 'اطلاعیه پیدا نشد',
  'Switch to English': 'English',
  'Switch theme': 'تغییر پوسته',
  'Dashboard': 'داشبورد',
  'Sign in': 'ورود',
  'Link to this update': 'لینک این به‌روزرسانی',
  'Link copied': 'لینک کپی شد',
};
