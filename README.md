[![ویدئوی معرفی MonitorFlare؛ برای دیدن با صدا کلیک کنید](.github/intro.webp)](https://cdn.jsdelivr.net/gh/s7net/MonitorFlare@e4e3ad54e8/.github/intro.mp4)

<div dir="rtl">

[English](README.en.md)

# مانیتورفلر (MonitorFlare)

یک صفحه‌ی وضعیت و ابزار پایش آپتایم که روی حساب کلادفلر خودتان اجرا می‌شود و فقط یک Worker و یک دیتابیس D1 لازم دارد. سرویس‌هایتان را تا هر یک دقیقه چک می‌کند، وقتی چیزی قطع شود خبر می‌دهد و به بازدیدکننده‌ها نشان می‌دهد چه چیزی بالاست. طوری ساخته شده که در پلن رایگان کلادفلر جا شود.

صفحه‌ی وضعیت و پنل مدیریت هم فارسی‌اند (راست‌به‌چپ، با تاریخ شمسی) و هم انگلیسی.

<img src=".github/features/01-intro.png" alt="صفحه‌ی وضعیت MonitorFlare روی موبایل">

## امکانات

### صفحه‌ی وضعیت

<img src=".github/features/02-status-page.png" width="49%" alt="صفحه‌ی وضعیت با آپتایم ۲۴ ساعت گذشته"> <img src=".github/features/04-outages.png" width="49%" alt="نقشه‌ی ساعتی قطعی‌های هفت روز اخیر یک سرویس">

- آپتایم ۲۴ ساعت، ۷ روز و ۳۰ روز، با یک صفحه‌ی جدا برای هر سرویس
- گروه‌های تودرتو، با لوگو و پرچم کشور برای هر سرویس
- اطلاعیه با خط زمانی به‌روزرسانی‌ها و سرویس‌هایی که درگیرند
- تعمیرات برنامه‌ریزی‌شده
- اعلان مرورگر برای بازدیدکننده‌ها، فید RSS و نشان SVG
- نام، لوگو، رنگ، CSS و جاوااسکریپت دلخواه خودتان

<img src=".github/features/05-announcements.png" width="49%" alt="خط زمانی یک اطلاعیه"> <img src=".github/features/06-maintenance.png" width="49%" alt="فرم برنامه‌ریزی تعمیرات">

### چک‌ها و هشدارها

<img src=".github/features/03-checks.png" width="49%" alt="فرم افزودن سرویس با پنج نوع چک"> <img src=".github/features/07-alerts.png" width="49%" alt="مقصدهای هشدار: تلگرام، دیسکورد، اسلک و مرورگر">

- درخواست HTTP با کد وضعیت، کلمه‌ی کلیدی و هدرهای دلخواه
- پورت TCP و رکوردهای DNS (نوع‌های A، AAAA، CNAME، MX، TXT و NS)
- درخواست HTTP یا پینگ از منطقه‌های دلخواه با [Globalping](https://globalping.io). بعد از یک خطا از سه نقطه پرسیده می‌شود و سرویس فقط وقتی قطع حساب می‌شود که بیشترشان همین را بگویند
- ضربان برای کران‌جاب‌ها و اسکریپت‌ها، با صدا زدن <code dir="ltr">/api/heartbeat/&lt;token&gt;</code>
- هشدار انقضای گواهی TLS، از ۱۴، ۷، ۳ و ۱ روز قبل
- فاصله‌ی چک ۱، ۲، ۳، ۵ یا ۱۰ دقیقه، و تعداد خطای لازم پیش از هشدار
- ارسال هشدار به تلگرام، اسلک، دیسکورد، وب‌هوک JSON و اعلان مرورگر
- برای هر سرویس، همه‌ی مقصدها یا فقط آن‌هایی که انتخاب می‌کنید
- متن قابل ویرایش پیام‌ها و یادآوری دوباره تا وقتی سرویس قطع است

### سرورها

- اندازه‌گیری مستقیم از روی خود سرور با [نود مانیتورفلر](https://github.com/s7net/monitorflare-node)؛ نصبش یک دستور است
- پردازنده و هر هسته، حافظه، هر دیسک، هر کارت شبکه، اتصال‌های TCP، دما و هسته‌ی سیستم‌عامل
- پرمصرف‌ترین سرویس‌ها، کانتینرها و پردازش‌ها، و پورت‌های باز
- نمودار از ۱ ساعت تا ۳۰ روز، و هشدار برای قطعی سرور یا گذشتن از حدی که تعیین می‌کنید
- دو روش اتصال: سرور خودش بفرستد، بدون پورت باز، یا مانیتورفلر از سرور بپرسد

### پنل مدیریت

<img src=".github/features/08-access.png" width="49%" alt="سطح دسترسی سفارشی برای هر بخش"> <img src=".github/features/09-passkey.png" width="49%" alt="صفحه‌ی ورود با دکمه‌ی کلید عبور">

- آدرس پنل را موقع نصب خودتان انتخاب می‌کنید؛ مسیر <code dir="ltr">/admin</code> خطای ۴۰۴ می‌دهد
- ورود با کلید عبور (passkey) به‌تنهایی، یا با رمز و کد اپ احراز هویت
- مدت ماندن در حساب از ۱ ساعت تا ۳۰ روز، که با هر استفاده از نو شروع می‌شود
- ادمین‌های بیشتر با سطح بیننده، ویرایشگر، مدیر یا سفارشی؛ هر کس رمزش را با یک لینک یک‌بارمصرف تعیین می‌کند
- پشتیبان‌گیری و بازیابی JSON، پشتیبان زمان‌بندی‌شده به تلگرام و گزارش SLA با فرمت CSV
- به‌روزرسانی از داخل پنل، دستی یا خودکار

## نصب

### با نصب‌کننده

پروژه‌ی [MonitorFlare-installer](https://github.com/s7net/MonitorFlare-installer) همه‌چیز را از داخل مرورگر راه می‌اندازد: دیتابیس را می‌سازد، Worker را آپلود می‌کند و زمان‌بندی را روشن می‌کند. فقط یک توکن API کلادفلر لازم دارید؛ دسترسی‌های لازم را خود نصب‌کننده نشان می‌دهد.

### از خط فرمان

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
| ۵۰ درخواست بیرونی در هر اجرا | چک‌ها حداکثر ۴۰ درخواست می‌فرستند. سرویس‌های بیشتر نوبتی چک می‌شوند، پس فاصله‌ی چک هر کدام بیشتر می‌شود؛ صفحه‌ی سرویس‌ها این را نشان می‌دهد |
| نوشتن ۱۰۰٬۰۰۰ ردیف D1 در روز | نتیجه‌ی هر دقیقه در یک ردیف جمع می‌شود و هر ۱۵ دقیقه به تاریخچه می‌رود |
| خواندن ۵ میلیون ردیف D1 در روز | جمع آپتایم ذخیره می‌شود و پاسخ‌های عمومی ۳۰ ثانیه دوباره استفاده می‌شوند |
| ۱۰۰٬۰۰۰ درخواست در روز | صفحه‌ی وضعیت باز حدود یک درخواست در دقیقه می‌فرستد، و وقتی تبش پنهان است هیچ. هر سرور با گزارش پنج‌دقیقه‌ای روزی حدود ۲۹۰ درخواست می‌فرستد |

چک‌های ناموفق یکی‌یکی هم ذخیره می‌شوند، پس قطعی طولانی نوشتن را بیشتر می‌کند. تاریخچه ۳۰ روز می‌ماند. اگر پلن پولی Workers را دارید، آن را در صفحه‌ی سرویس‌ها انتخاب کنید تا سقف چک در هر اجرا بالاتر برود.

## امنیت

- رمزها با PBKDF2 نمک‌دار ذخیره می‌شوند. بعد از پنج ورود ناموفق، آن آدرس تا ۱۵ دقیقه مسدود می‌شود.
- توکن‌های کلادفلر و تلگرام روی سرور می‌مانند و پنل فقط چهار نویسه‌ی آخرشان را نشان می‌دهد.
- **فایل پشتیبان اطلاعات محرمانه دارد**، از جمله توکن‌ها و هش رمز. جای امنی نگهش دارید.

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
```

</div>

دو تست <code dir="ltr">budget.mjs</code> و <code dir="ltr">outage.mjs</code> نسخه‌ای از Node.js می‌خواهند که فایل TypeScript را مستقیم اجرا کند، مثل ۲۴.

برای انتشار نسخه‌ی جدید، <code dir="ltr">dist/index.js</code> را در مخزن نصب‌کننده به <code dir="ltr">public/worker-bundle.js</code> کپی کنید. وقتی روی <code dir="ltr">main</code> قرار بگیرد، پنل‌ها آن را به‌عنوان به‌روزرسانی نشان می‌دهند.

## مجوز

پروژه با مجوز MIT منتشر شده است.

</div>
