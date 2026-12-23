import { boot } from './api';

// Public pages default to Persian; the admin panel and sign-in stay in English.
const isPublic = boot.view !== 'admin' && boot.view !== 'login';
const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem('mf-lang');
export const lang: 'fa' | 'en' = isPublic && saved !== 'en' ? 'fa' : 'en';
export const isFa = lang === 'fa';

export function setLang(next: 'fa' | 'en') {
  localStorage.setItem('mf-lang', next);
  location.reload();
}

if (isFa && typeof document !== 'undefined') {
  document.documentElement.lang = 'fa';
  document.documentElement.dir = 'rtl';
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://cdn.jsdelivr.net/npm/vazirmatn@33.0.3/Vazirmatn-font-face.css';
  document.head.appendChild(font);
}

/** Persian for an English interface string; English (or anything missing) passes through. */
export const t = (text: string) => (isFa ? FA[text] ?? text : text);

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
  '← Back to status': '→ بازگشت به وضعیت',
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
  'Updated': 'به‌روزشده',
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
  'Investigating': 'در حال بررسی',
  'Identified': 'علت پیدا شد',
  'Monitoring': 'زیر نظر',
  'Resolved': 'برطرف شد',
  'Started': 'شروع',
  '← All announcements': '→ همه اطلاعیه‌ها',
  'Announcement not found': 'اطلاعیه پیدا نشد',
  'Switch to English': 'English',
  'Switch theme': 'تغییر پوسته',
};
