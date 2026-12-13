# سامانه مالی پایگاه | Cloudflare Edition

این نسخه برای استقرار روی **Cloudflare Workers + D1** آماده شده است. سایت، API و ربات سروش‌پلاس در یک Worker اجرا می‌شوند و اطلاعات در D1 ذخیره می‌شوند؛ نیازی به Express یا PostgreSQL/Neon نیست.

## امکانات منتقل‌شده
- ورود کاربران و مدیران با شماره موبایل و رمز عبور
- نشست امن مبتنی بر کوکی امضاشده و ذخیره نشست‌ها در D1
- تغییر رمز عبور
- داشبورد شخصی و مدیریتی
- تعریف برنامه، ثبت بدهی، ثبت پرداخت جزئی/تسویه و حذف بدهی
- مدیریت افراد، غیرفعال‌سازی با حفظ سوابق مالی و مدیریت مدیران
- ورود افراد از Excel و دریافت قالب و خروجی Excel
- ربات سروش‌پلاس با Webhook، ورود امن کاربران و مدیران، مشاهده بدهی شخصی و گزارش کلی مدیران
- ذخیره آخرین ورود و تاریخچه ۵۰۰ ورود اخیر در جدول `login_history`
- حفظ رابط کاربری فعلی در `public/`

> این بسته دیتابیس Neon قبلی را به‌صورت خودکار منتقل نمی‌کند. اگر اطلاعات قبلی مهم هستند، قبل از شروع باید از Neon خروجی بگیرید و داده‌ها را به ساختار D1 وارد کنید. فایل `schema.sql` فقط ساختار و رکورد سیستمی «بدهی گذشته» را می‌سازد.

## ۱) ساخت دیتابیس D1

در ریشه پروژه:

```bash
npm install
npx wrangler login
npx wrangler d1 create paygah-mali-db
```

خروجی دستور ساخت D1 شامل `database_id` است. آن را در `wrangler.toml` جایگزین مقدار `REPLACE_WITH_D1_DATABASE_ID` کنید.

سپس جداول را بسازید:

```bash
npx wrangler d1 execute paygah-mali-db --remote --file=./schema.sql
```

## ۲) تنظیم Secret نشست

یک مقدار تصادفی و طولانی برای امضای نشست تنظیم کنید:

```bash
npx wrangler secret put SESSION_SECRET
```

مقدار را در ورودی مخفی ترمینال وارد کنید. این مقدار را در GitHub قرار ندهید.

## ۳) ساخت اولین مدیر

```bash
node scripts-create-admin.js "نام مدیر" 09120000000 "یک-رمز-قوی-حداقل-۱۲-کاراکتری"
npx wrangler d1 execute paygah-mali-db --remote --file=./admin-seed.sql
```

پس از موفقیت، فایل `admin-seed.sql` را حذف کنید. رمز مدیر در فایل SQL به‌صورت هش‌شده ذخیره می‌شود.

## ۴) اجرای آزمایشی

```bash
npm run dev
```

برای محیط محلی، دیتابیس محلی را نیز بسازید:

```bash
npx wrangler d1 execute paygah-mali-db --local --file=./schema.sql
```

## ۵) انتشار روی Cloudflare

```bash
npm run deploy
```

یا مخزن را به Cloudflare Workers متصل کنید و Build/Deploy را از GitHub انجام دهید. دستور Deploy در تنظیمات Build باید `npm run deploy` باشد.

## اتصال ربات سروش‌پلاس

پس از Deploy سایت، در تنظیمات Worker از مسیر **Settings → Variables and Secrets** این مقادیر را اضافه کنید:

| نام متغیر | نوع | توضیح |
|---|---|---|
| `SOROUSH_BOT_TOKEN` | Secret | توکن دریافتی از بات‌ساز سروش‌پلاس |
| `SETUP_TOKEN` | Secret | همان توکن راه‌اندازی امن؛ برای ثبت Webhook نیز استفاده می‌شود |
| `SITE_URL` | Variable | آدرس HTTPS نهایی سایت، بدون اسلش انتهایی |
| `SOROUSH_API_BASE` | Variable (اختیاری) | پیش‌فرض: `https://api.splus.ir/bot` |
| `SOROUSH_WEBHOOK_SECRET` | Secret (اختیاری) | اگر تنظیم نشود، از توکن ربات مشتق می‌شود |

بعد از افزودن یا تغییر متغیرها، Worker را Deploy کنید. سپس جداول ربات را فقط یک بار با این دستور بسازید:

```powershell
npx.cmd wrangler d1 migrations apply paygah-mali-db --remote
```

برای ثبت Webhook، در PowerShell دستور زیر را اجرا کنید و مقادیر نمونه را با اطلاعات خودتان جایگزین کنید:

```powershell
$headers = @{ Authorization = "Bearer YOUR_SETUP_TOKEN" }
Invoke-RestMethod -Method Post -Uri "https://YOUR-WORKER-DOMAIN/api/soroush/setup" -Headers $headers
```

اگر پاسخ `ok: true` دریافت شد، Webhook ثبت شده است. سپس در سروش‌پلاس ربات را باز کنید و `/start` را بفرستید. کاربر با شماره موبایل و رمز فعلی سایت وارد می‌شود. رمز در پیام خصوصی دریافت می‌شود و ربات تلاش می‌کند پیام حاوی رمز را حذف کند؛ با این حال حذف پیام را تضمین امنیتی مطلق در نظر نگیرید.

**نکته:** این اتصال از همان جدول `people` و همان هش رمز عبور در D1 استفاده می‌کند؛ حساب جداگانه‌ای برای ربات ساخته نمی‌شود. دسترسی گزارش کلی فقط برای مدیران سامانه فعال است.

## اتصال GitHub

1. محتوای این ZIP را در مخزن GitHub قرار دهید.
2. در Cloudflare وارد Workers & Pages شوید و Create application را انتخاب کنید.
3. مخزن GitHub را متصل و نوع پروژه را Worker انتخاب کنید.
4. فایل `wrangler.toml` باید در ریشه مخزن باشد.
5. پس از تنظیم `database_id` و Secret، Deploy را انجام دهید.
6. در تنظیمات Worker بررسی کنید Binding دیتابیس با نام `DB` به دیتابیس `paygah-mali-db` متصل باشد و Static Assets با نام `ASSETS` فعال باشد.

## ساختار

```text
Mali-main/
├── public/                 # رابط کاربری فعلی
├── src/worker.js           # API و منطق برنامه روی Workers
├── migrations/             # نسخه‌بندی ساختار D1
├── schema.sql              # ساخت کامل جداول
├── wrangler.toml           # تنظیمات Worker، Assets و D1
├── package.json
└── scripts-create-admin.js # ساخت مدیر اولیه
```

## نکات فنی و محدودیت‌ها

- ربات سروش‌پلاس از طریق Webhook اجرا می‌شود؛ برای کارکرد آن باید توکن ربات و Webhook را تنظیم کنید.
- این نسخه از Cloudflare D1 استفاده می‌کند؛ Neon و PostgreSQL لازم نیستند.
- فایل اکسل در حافظه Worker پردازش می‌شود؛ محدودیت حجم آپلود باید در استفاده عملی با فایل‌های واقعی بررسی شود.
- در Cloudflare مقدار `SESSION_SECRET` را حتماً تنظیم کنید. مقدار پیش‌فرض فقط برای توسعه است.
- برای استفاده واقعی، قبل از Deploy عمومی، ورود مدیر، ثبت بدهی، پرداخت، و عملیات Excel را در محیط آزمایشی بررسی کنید.
- فایل ZIP شامل داده‌های قبلی Neon نیست؛ هیچ داده‌ای از دیتابیس قبلی در این بسته قابل بازیابی نیست.
