# Waslny Orders — Landing Page (apps/website)

صفحة هبوط مستقلة لمشروع **وصلني أوردر | Waslny Orders**، مبنية بـ HTML/CSS/JS خالص
(بدون أي framework أو مكتبات خارجية) ويقدّمها خادم Node بلا أي اعتماديات.

الخدمة مستقلة تماماً عن تطبيق Flutter وعن الـ Backend (NestJS) وقاعدة البيانات:
لا تقرأ متغيرات بيئتها ولا تتقاطع مع منفذها أو مساراتها.

## الملفات

| الملف | الوصف |
|---|---|
| `index.html` | الصفحة الرئيسية (Hero، الخدمات، كيف تعمل، المميزات، المندوبون، التحميل، التواصل) |
| `privacy.html` | سياسة الخصوصية (النص العربي الكامل + ملخص إنجليزي) |
| `terms.html` | شروط الاستخدام (عربي + ملخص إنجليزي) — **يحتاج مراجعة قانونية قبل الإطلاق** |
| `delete-account.html` | خطوات طلب حذف الحساب |
| `404.html` | صفحة الخطأ (تُقدَّم بـ HTTP 404 حقيقي) |
| `styles.css` | نظام التصميم كاملاً (Mobile First + خصائص منطقية RTL/LTR) |
| `main.js` | الترجمة AR/EN، قائمة الهاتف، الظهور عند التمرير، التنقل النشط، التنبيهات |
| `server.mjs` | خادم ثابت: gzip، هيدرات أمان، `SITE_URL`، `/health`، 404 صحيح |
| `robots.txt` / `sitemap.xml` / `site.webmanifest` | ملفات SEO وPWA |
| `assets/img/*` | الصور المشتقة من أصول التطبيق (شعار + صورة المندوب + OG + أيقونات) |
| `railway.json` | إعدادات بناء وتشغيل الخدمة على Railway |
| `package.json` | بدون أي dependencies — `npm start` فقط |
| `scripts/verify.mjs` | فحص وقت البناء: الملفات، ترجمة كل النصوص، منع الموارد الخارجية |
| `tools/build-images.ps1` | أداة إعادة توليد الصور من `apps/mobile/assets` |

## التشغيل محلياً

```powershell
cd apps/website
npm run check        # فحص الملفات والترجمة
$env:PORT = "5180"
npm start            # http://localhost:5180
```

إعادة توليد الصور (اختياري، تتطلب Windows PowerShell):

```powershell
npm run build:images
```

## النشر على Railway

الخدمة جديدة بالكامل داخل الـ Railway Project الحالي، ولا تمس الخدمة الحالية
(`waslny-orders-production.up.railway.app`) ولا قاعدة البيانات.

1. من لوحة Railway: **+ New Service → Deploy from GitHub repo** → نفس المستودع `waslny-orders`.
2. أضبط **Root Directory** = `apps/website` (مهم جداً حتى لا يُبنى الـ monorepo كاملاً).
   Railway يقرأ `railway.json` الموجود داخل المجلد تلقائياً:
   - Build: `npm install --omit=dev && npm run check`
   - Start: `npm start` (يستمع على `0.0.0.0:$PORT`)
   - Health check: `/health`
3. **Settings → Networking → Generate Domain** للحصول على رابط مؤقت
   (مثال: `waslny-website-xxxx.up.railway.app`). لا تشترِ دومين الآن.
4. لا تضف أي متغيرات بيئية للخدمة الحالية، ولا تغيّر متغيرات القاعدة أو الـ Backend.

### متغيرات البيئة

| المتغير | مطلوب؟ | الوصف |
|---|---|---|
| `PORT` | تلقائي | يوفّره Railway؛ الخادم يستخدمه تلقائياً |
| `SITE_URL` | اختياري | رابط الموقع النهائي، مثل `https://example.com`. عند ضبطه يعيد الخادم كتابة رابط Canonical وOpen Graph و`robots.txt` و`sitemap.xml` تلقائياً بدل الرابط المؤقت |
| `API_BASE_URL` | مطلوب لمسار `/download` | عنوان API العام، مثل `https://wasalny-orders-production.up.railway.app/api/v1`. يستخدم للخادم فقط ولا يظهر في الملفات العامة |
| `DOWNLOAD_ALLOWED_HOSTS` | مطلوب لمسار `/download` | مضيفات HTTPS مسموح بها مفصولة بفاصلة، مثل `files.example.com,*.supabase.co` |

لا توجد أسرار أو مفاتيح في هذه الخدمة إطلاقاً.

## الربط بالدومين وفهرسة Google

1. بعد شراء الدومين: أضفه في Railway (Settings → Networking → Custom Domain) وفعّل HTTPS.
2. اضبط `SITE_URL` على الرابط الرسمي ثم أعد النشر (يفعل تحديث canonical/OG/sitemap/robots).
   (بديل يدوي: استبدل النص `https://waslny-orders.up.railway.app` في `index.html`
   و`privacy.html` و`terms.html` و`delete-account.html` و`sitemap.xml` و`robots.txt`.)
3. أنشئ حساباً في **Google Search Console**، تحقق ملكية الدومين، ثم أرسل `sitemap.xml`.
4. لا يُدّعى أن الموقع مفهرس قبل إتمام هذه الخطوات فعلياً.

## ملاحظات محتوى

- **تحميل Android وGoogle Play**: يلزم ضبط API_BASE_URL وDOWNLOAD_ALLOWED_HOSTS ليعمل `/download`؛ شارة Google Play تبقى «قريباً» بينما زر التحميل يقرأ الرابط العام من `/app/version` ويتحقق من المضيف.
  ويفترض موافقة صاحب المشروع قبل إضافة أي رابط تحميل.
- **لا أرقام دخل أو أرباح** في قسم المناديب، ولا ادعاءات فهرسة أو تقييمات.
- **التواصل**: البريد `wasalnyordars2026@outlook.sa` هو البريد الموجود فعلياً في
  سياسة الخصوصية الحالية. زر واتساب وزر التواصل الاجتماعي معطّلة (`data-coming-soon`)
  لحين توفر الأرقام والروابط الرسمية — **لم يُخترع أي رقم أو حساب**.
- **لا نموذج تواصل**: لا يوجد endpoint تواصل آمن في الـ Backend، لذا استُخدم `mailto:` مباشرة.
- `privacy.html` و`delete-account.html` مأخوذة حرفياً من `apps/landing` (النسخة المستضافة
  على Firebase) ليبقى النص القانوني واحداً — يجب تحديث النسختين معاً عند أي تعديل.
- `terms.html` مكتوب ليعكس آلية عمل التطبيق الفعلية، ويجب مراجعته قانونياً قبل الإطلاق.

## فحص ما قبل النشر

```powershell
npm run check        # الملفات + الترجمة + منع الموارد الخارجية
npm start            # ثم تصفح: /  privacy  terms  delete-account  404
```

نتائج الفحص على هذا الإصدار: Lighthouse — إمكانية الوصول 100، أفضل الممارسات 100،
SEO 100، وصفر أخطاء Console في كل الصفحات.
