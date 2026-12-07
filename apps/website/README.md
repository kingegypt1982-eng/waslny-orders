# Waslny Orders — Landing Page (apps/website)

صفحة مستقلة لمشروع **وصلني أوردر | Waslny Orders**، مبنية بـ HTML/CSS/JS خالص
ويقدّمها خادم Node خفيف. الاعتمادية الوحيدة وقت التشغيل هي `qrcode` المطلوبة لتوليد `/qr.svg`،
وتُستخدم أيضاً أثناء الفحص والبناء.

الخدمة منفصلة عن قاعدة بيانات الـ Backend. يستدعي الخادم فقط endpoint العام
`GET {API_BASE_URL}/app/version` داخل `/download`، ويتحقق من مضيف رابط الملف قبل التحويل.

## الملفات

| الملف | الوصف |
|---|---|
| `index.html` | الصفحة الرئيسية (Hero، الخدمات، كيف تعمل، المميزات، المندوبون، التحميل، FAQ، التواصل) |
| `privacy.html` | سياسة الخصوصية (النص العربي الكامل + ملخص إنجليزي) |
| `terms.html` | شروط الاستخدام (عربي + ملخص إنجليزي) — **يحتاج مراجعة قانونية قبل الإطلاق** |
| `delete-account.html` | خطوات طلب حذف الحساب |
| `404.html` | صفحة الخطأ (تُقدَّم بـ HTTP 404 حقيقي) |
| `styles.css` | نظام التصميم كاملاً (Mobile First + خصائص منطقية RTL/LTR) |
| `main.js` | الترجمة AR/EN، قائمة الهاتف، الظهور عند التمرير، التنقل النشط، التنبيهات |
| `server.mjs` | خادم ثابت: gzip/Brotli، CSP ورؤوس أمان، `SITE_URL`، `/healthz`، `/download`، 404 صحيح |
| `robots.txt` / `sitemap.xml` / `site.webmanifest` | ملفات SEO وPWA |
| `assets/img/*` | الصور المشتقة من أصول التطبيق (شعار + صورة المندوب + OG + أيقونات) |
| `railway.json` | إعدادات بناء وتشغيل الخدمة على Railway |
| `package.json` | `qrcode` هي الاعتمادية الوحيدة وقت التشغيل (لتوليد `/qr.svg`) وتُستخدم أيضاً في الفحص |
| `scripts/verify.mjs` | فحص الملفات، i18n، JSON-LD، QR، الروابط والرؤوس والمسارات محليًا |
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
  - Install: `npm ci` (يشغّله Nixpacks تلقائياً من `package-lock.json`)
  - Build: `npm run check && npm prune --omit=dev`
   - Start: `npm start` (يستمع على `0.0.0.0:$PORT`)
  - Health check: `/healthz` (لا يعتمد على API الخارجي)
3. **Settings → Networking → Generate Domain** للحصول على رابط مؤقت
   (مثال: `waslny-website-xxxx.up.railway.app`). لا تشترِ دومين الآن.
4. لا تضف أسرار الـ Backend (قاعدة البيانات أو المفاتيح) إلى خدمة الموقع.
   لكن خدمة API تحتاج `SITE_URL` مساوياً لأصل الموقع العام (بنفس `https://`)
   حتى تسمح بـ CORS لمسارَي `/api/v1/public/leads` و`/api/v1/public/site-settings`.

### متغيرات البيئة

| المتغير | مطلوب؟ | الوصف |
|---|---|---|
| `PORT` | تلقائي | يوفّره Railway؛ الخادم يستخدمه تلقائياً |
| `SITE_URL` | موصى به | أصل الموقع العام، مثل `https://example.com`، ويجب أن يكون HTTPS لتفعيل `/qr.svg`. يبني canonical وOpen Graph و`robots.txt` و`sitemap.xml` |
| `DOWNLOAD_QR_URL` | اختياري | رابط APK المباشر المستخدم فقط في الصورة الثابتة `assets/qr-download.svg` للاستخدام الخارجي. لا يغيّر رمز QR المعروض في الصفحة، فهو يتبع `${SITE_URL}/download?src=qr`. الافتراضي هو رابط Supabase الحالي |
| `API_BASE_URL` | مطلوب | عنوان API العام، مثل `https://waslny-orders-production.up.railway.app/api/v1` (لاحظ `waslny` بدون ألف بعد الواو). يُستخدم لمسار `/download` ولنموذج الانضمام، ويظهر في `siteConfig` داخل الصفحة |
| `DOWNLOAD_ALLOWED_HOSTS` | مطلوب لمسار `/download` | مضيفات HTTPS مسموح بها مفصولة بفاصلة، مثل `files.example.com,*.supabase.co` |
| `PROMO_VIDEO_URL` | اختياري | رابط فيديو تعريفي HTTPS على مضيف مسموح. عند تركه فارغاً لا يظهر قسم الفيديو |
| `PROMO_VIDEO_ALLOWED_HOSTS` | اختياري | مضيفات الفيديو المسموح بها مفصولة بفاصلة، والافتراضي `nqgfnwsildzmzoadwhii.supabase.co` |

انسخ `.env.example` للقيم المحلية وعدّلها. لا تضع مفاتيح أو بيانات دخول؛ `DOWNLOAD_ALLOWED_HOSTS` قائمة مضيفات فقط.

## الربط بالدومين وفهرسة Google

1. بعد شراء الدومين: أضفه في Railway (Settings → Networking → Custom Domain) وفعّل HTTPS.
2. اضبط `SITE_URL` على الرابط الرسمي ثم أعد النشر؛ يعاد بناء canonical/OG/sitemap/robots تلقائيًا.
   رمز QR المعروض في الصفحة يفتح `${SITE_URL}/download?src=qr` (ثم يُحوَّل إلى رابط APK المباشر)،
   لذلك يبقى صالحاً عند تغيير ملف التطبيق. أما `DOWNLOAD_QR_URL` فيخص الصورة الثابتة للطباعة فقط.
3. أنشئ حساباً في **Google Search Console**، تحقق ملكية الدومين، ثم أرسل `sitemap.xml`.
4. لا يُدّعى أن الموقع مفهرس قبل إتمام هذه الخطوات فعلياً.

## ملاحظات محتوى

- **تحميل Android وGoogle Play**: يلزم ضبط API_BASE_URL وDOWNLOAD_ALLOWED_HOSTS ليعمل `/download`؛ شارة Google Play تبقى «قريباً» بينما زر التحميل يقرأ الرابط العام من `/app/version` ويتحقق من المضيف.
  ويفترض موافقة صاحب المشروع قبل إضافة أي رابط تحميل.
- **لا أرقام دخل أو أرباح** في قسم المناديب، ولا ادعاءات فهرسة أو تقييمات.
- **لقطات التطبيق**: ضع صور الشاشات الحقيقية في `assets/screens/` بأي أسماء وبصيغ `.png`/`.jpg`/`.jpeg`/`.webp`.
  يبني الخادم قائمة الصور وأبعادها تلقائياً ويحقنها في `index.html`، ولا يظهر إلا ما يوجد فعلاً.
- **الفيديو التعريفي**: يُضبط عبر `PROMO_VIDEO_URL` (ويعرض `assets/media/poster.jpg` كغلاف). لا يُقدَّم أي ملف فيديو محلي
  من الموقع (`.mp4`/`.mov`/`.webm` تعيد 404)، ويجب أن يكون الرابط HTTPS على مضيف مدرج في `PROMO_VIDEO_ALLOWED_HOSTS`.
- **التواصل**: البريد `wasalnyordars2026@outlook.sa` هو البريد الموجود فعلياً في
  سياسة الخصوصية الحالية. زر واتساب وزر التواصل الاجتماعي معطّلة (`data-coming-soon`)
  لحين توفر الأرقام والروابط الرسمية — **لم يُخترع أي رقم أو حساب**.
- **لا نموذج تواصل**: لا يوجد endpoint تواصل آمن في الـ Backend، لذا استُخدم `mailto:` مباشرة.
- `privacy.html` و`delete-account.html` مأخوذة حرفياً من `apps/landing` (النسخة المستضافة
  على Firebase) ليبقى النص القانوني واحداً — يجب تحديث النسختين معاً عند أي تعديل.
- `terms.html` مكتوب ليعكس آلية عمل التطبيق الفعلية، ويجب مراجعته قانونياً قبل الإطلاق.
- **روابط التواصل الاجتماعي والبريد الإلكتروني**: تُضبط عبر الـ Admin Dashboard → صفحة إعدادات الموقع
  (أو مباشرةً عبر `PUT /api/v1/admin/site-settings` في الـ API) والحقول: `facebookUrl`, `instagramUrl`,
  `tiktokUrl`, `whatsappNumber`, `supportEmail`. تحتوي على روابط HTTPS فقط؛ أي رابط فارغ أو
  غير صالح يُخفى تلقائياً. الكاش 60 ثانية **داخل سيرفر الموقع نفسه** (ذاكرة العملية، وليس على حافة
  Railway ولا في متصفح الزائر)؛ بعد انتهائه يُعاد جلب الإعدادات ويظهر التحديث في الفوتر والصفحة
  `/links` و JSON-LD `sameAs`.
- **رمز QR للتحميل**: يظهر في قسم الـ Showcase بجانب زر "حمّل التطبيق" على الشاشات > 1080px فقط.
  يُولّد من `${SITE_URL}/download?src=qr` عند توفر `SITE_URL` HTTPS؛ إذا لم يكن مُضبوطاً أو غير HTTPS
  يُخفى القسم بالكامل. يمكن تحميل صورة الـ QR للطباعة من الرابط "حمّل صورة الـ QR للطباعة".

## فحص ما قبل النشر

```powershell
npm run check        # الملفات + الترجمة + منع الموارد الخارجية
npm start            # ثم تصفح: /  privacy  terms  delete-account  404
```

ينفذ `npm run check` اختبارات HTTP محلية لـ`/`, `/download` (302 و503), `/healthz`, 404,
المسارات traversal، الرؤوس الأمنية والضغط، ويتحقق أيضاً من حقن قائمة لقطات الشاشة وبيانات الفيديو التعريفي.
لا يتطلب خادمًا خارجيًا.
