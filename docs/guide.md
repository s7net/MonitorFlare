<div dir="rtl">

# راهنمای مانیتورفلر

[برگشت به صفحه‌ی اول](../README.md)

## نصب از خط فرمان

به Node.js و یک حساب کلادفلر نیاز دارید.

۱. کد را بگیرید:

<div dir="ltr">

```bash
git clone https://github.com/s7net/MonitorFlare.git
cd MonitorFlare
npm install
npx wrangler login
```

</div>

۲. دیتابیس را بسازید و مقدار <code dir="ltr">database_id</code> را نگه دارید:

<div dir="ltr">

```bash
npx wrangler d1 create monitorflare
```

</div>

۳. فایل <code dir="ltr">wrangler.toml</code> را در پوشه‌ی پروژه بسازید. این فایل در مخزن نیست، چون شناسه‌های خودتان در آن است.

<div dir="ltr">

```toml
name = "monitorflare"
main = "src/index.ts"
compatibility_date = "2024-09-23"
compatibility_flags = ["nodejs_compat_v2"]

[[d1_databases]]
binding = "DB"
database_name = "monitorflare"
database_id = "your-database-id"

[triggers]
crons = ["* * * * *"]
```

</div>

کران را روی هر دقیقه نگه دارید. فاصله‌ی چک‌ها از داخل پنل تنظیم می‌شود.

۴. جدول‌ها را بسازید و دیپلوی کنید:

<div dir="ltr">

```bash
npm run db:migrate:remote
npm run deploy
```

</div>

۵. رمز اولیه را بگذارید. خود Wrangler مقدار را می‌پرسد:

<div dir="ltr">

```bash
npx wrangler secret put ADMIN_PASSWORD
```

</div>

۶. آدرس پنل را خودتان انتخاب کنید. آدرس پیش‌فرض، یعنی <code dir="ltr">/manage-x7k9</code>، را همه می‌دانند:

<div dir="ltr">

```bash
npx wrangler d1 execute monitorflare --remote --command "INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_panel_path', '/your-path')"
```

</div>

۷. آدرس <code dir="ltr">https://&lt;your-worker&gt;/your-path</code> را باز کنید و با نام کاربری <code dir="ltr">admin</code> وارد شوید. بعد در پنل:

- رمز را از بخش **پروفایل** عوض کنید. رمز جدید به‌صورت هش نمک‌دار در دیتابیس ذخیره می‌شود و جای رمز اولیه را می‌گیرد؛ بعد از آن می‌توانید <code dir="ltr">ADMIN_PASSWORD</code> را حذف کنید.
- دامنه‌ی عمومی را در **تنظیمات** بگذارید تا لینک‌های داخل هشدارها درست باشند.

## پیکربندی

تقریباً همه‌چیز از پنل مدیریت تنظیم و در D1 ذخیره می‌شود. این مقدارهای محرمانه (secret) برای Worker اختیاری‌اند:

| نام | کاربرد |
|---|---|
| <code dir="ltr">ADMIN_PASSWORD</code> | رمز اولیه، تا وقتی رمزی در پنل ذخیره شود |
| <code dir="ltr">CF_API_TOKEN</code> | اجازه می‌دهد Worker خودش را به‌روز کند؛ دسترسی ویرایش Workers Scripts لازم دارد |
| <code dir="ltr">SESSION_SECRET</code> | نشست‌ها را امضا می‌کند؛ بدون آن، یک مقدار تصادفی ساخته و در D1 نگه‌داری می‌شود |
| <code dir="ltr">TELEGRAM_BOT_TOKEN</code>، <code dir="ltr">TELEGRAM_CHAT_ID</code> | ربات جایگزین برای هشدارها، وقتی هیچ مقصدی در پنل آن‌ها را نمی‌فرستد |
| <code dir="ltr">TELEGRAM_BACKUP_CHAT_ID</code> | چت جایگزین برای پشتیبان‌ها |

اگر <code dir="ltr">SESSION_SECRET</code> را خودتان بگذارید، تغییر رمز مالک نشست‌های دیگرش را نمی‌بندد.

### نشان‌ها و فید

| آدرس | محتوا |
|---|---|
| <code dir="ltr">/badge.svg</code> | وضعیت همه‌ی سرویس‌ها |
| <code dir="ltr">/badge/&lt;service id&gt;.svg</code> | وضعیت یک سرویس |
| <code dir="ltr">/incidents.rss</code> | اطلاعیه‌ها |

برای تغییر متن نشان، <code dir="ltr">?label=API</code> را به آدرسش اضافه کنید.

## بازیابی از تلگرام

در «پشتیبان‌گیری و بازیابی» ربات و چت را ذخیره کنید و «بازیابی از تلگرام» را روشن کنید. ربات ۱۰ پشتیبان آخر را با دستور <code dir="ltr">/backups</code> نشان می‌دهد و فایل‌هایی را که برایش بفرستید هم برمی‌گرداند. اگر پشتیبان چند بخش است، همه را بفرستید. پیش از هر بازیابی، یک نسخه از وضعیت فعلی به همان چت می‌آید.

در پلن رایگان هر دقیقه یک فایل برمی‌گردد. ربات فقط در چت پشتیبان جواب می‌دهد و در گروه فقط به مدیرها. برای فرستادن فایل در گروه، ربات را مدیر کنید. فایل‌های بزرگ‌تر از ۲۰ مگابایت و پشتیبان‌های نسخه‌های قدیمی را از پنل برگردانید.

## به‌روزرسانی

- **از پنل:** بخش **به‌روزرسانی‌ها** را باز کنید. آخرین نسخه از مخزن نصب‌کننده گرفته می‌شود و جای کد فعلی می‌نشیند. داده‌ها و تنظیمات می‌مانند.
- **از خط فرمان:** این دستورها را به ترتیب اجرا کنید:

<div dir="ltr">

```bash
git pull
npm install
npm run db:migrate:remote
npm run deploy
```

</div>

اول یک پشتیبان بگیرید. وقتی یک بار در نسخه‌ای با هش نمک‌دار (دسامبر ۲۰۲۶ به بعد) وارد شوید، نسخه‌های قدیمی‌تر دیگر رمزتان را نمی‌شناسند.

## محدودیت‌های پلن رایگان

| محدودیت کلادفلر | راه‌حل |
|---|---|
| ۵۰ درخواست بیرونی در هر اجرا | چک‌ها حداکثر ۴۰ درخواست می‌فرستند. سرویس‌های بیشتر نوبتی چک می‌شوند، پس فاصله‌ی چک هر کدام بیشتر می‌شود؛ صفحه‌ی سرویس‌ها این را نشان می‌دهد. چک‌هایی که عامل‌ها انجام می‌دهند در این سقف نیست |
| نوشتن ۱۰۰٬۰۰۰ ردیف D1 در روز | نتیجه‌ی هر دقیقه در یک ردیف جمع می‌شود و هر ۱۵ دقیقه به تاریخچه می‌رود |
| خواندن ۵ میلیون ردیف D1 در روز | جمع آپتایم ذخیره می‌شود و پاسخ‌های عمومی ۳۰ ثانیه دوباره استفاده می‌شوند |
| ۱۰۰٬۰۰۰ درخواست در روز | صفحه‌ی وضعیت باز حدود یک درخواست در دقیقه می‌فرستد، و وقتی تبش پنهان است هیچ. هر سرور با گزارش پنج‌دقیقه‌ای روزی حدود ۲۹۰ درخواست می‌فرستد |

چک‌های ناموفق یکی‌یکی هم ذخیره می‌شوند، پس قطعی طولانی نوشتن را بیشتر می‌کند. تاریخچه ۳۰ روز می‌ماند. اگر پلن پولی Workers را دارید، آن را در صفحه‌ی سرویس‌ها انتخاب کنید تا سقف چک در هر اجرا بالاتر برود. صفحه‌ی «مصرف» در پنل نشان می‌دهد امروز چقدر از سهمیه رفته است؛ توکن کلادفلر برایش دسترسی `Account Analytics: Read` لازم دارد.

## توسعه

کد Worker در <code dir="ltr">src/</code> است (با Elysia، Drizzle و D1). رابط کاربری در <code dir="ltr">web/</code> است (با React و Cloudflare Kumo) و خروجی‌اش در <code dir="ltr">src/modules/ui/assets.generated.ts</code> قرار می‌گیرد.

<div dir="ltr">

```bash
npm install
npm --prefix web install
npm --prefix web run build
npm run db:migrate:local
npm run dev
```

</div>

برای رمز محلی، <code dir="ltr">ADMIN_PASSWORD=...</code> را در فایل <code dir="ltr">.dev.vars</code> بگذارید.

تست‌ها را روی نسخه‌ی بیلدشده اجرا کنید:

<div dir="ltr">

```bash
npx wrangler deploy --dry-run --outdir dist
node tests/release.mjs dist/index.js
node tests/accounts.mjs dist/index.js
node tests/budget.mjs
node tests/outage.mjs
node tests/rich-text.mjs
node tests/telegram.mjs
node tests/confirm.mjs dist/index.js
node tests/globalping.mjs dist/index.js
node tests/nodes.mjs dist/index.js
node tests/backup.mjs dist/index.js
```

</div>

دو تست <code dir="ltr">budget.mjs</code> و <code dir="ltr">outage.mjs</code> نسخه‌ای از Node.js می‌خواهند که فایل TypeScript را مستقیم اجرا کند، مثل ۲۴.

برای انتشار نسخه‌ی جدید، <code dir="ltr">dist/index.js</code> را در مخزن نصب‌کننده به <code dir="ltr">public/worker-bundle.js</code> کپی کنید. وقتی روی <code dir="ltr">main</code> قرار بگیرد، پنل‌ها آن را به‌عنوان به‌روزرسانی نشان می‌دهند.

</div>
