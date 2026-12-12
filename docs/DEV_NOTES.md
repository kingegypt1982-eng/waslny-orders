# DEV_NOTES

## Routing providers (OpenRouteService)

الواجهة `RoutingProvider` في `apps/api/src/routing/routing-provider.ts` تفصل الـ endpoints عن مزوّد المسارات. التنفيذ الحالي:

- `OrsRoutingProvider`: يستخدم OpenRouteService (profile `driving-car`) للاتجاهات وORS Pelias للترميز الجغرافي. الإحداثيات تُرسل لـORS بترتيب `[longitude, latitude]`.
- `StraightLineRoutingProvider`: احتياطي离线 يحسب haversine ومسافة خط مستقيم ويضع `approximate=true`.

الاختيار عبر `ROUTING_PROVIDER` (الافتراضي `ors`). إن لم يكن `ORS_API_KEY` موجودًا أو كان المزوّد غير متاح، يعمل الاحتياطي تلقائيًا ولا يفشل الإقلاع. لا يُطبع المفتاح ولا روابط ORS في اللوج.

حدود الخطة المجانية المتوقعة: ~2000 طلب/day و~40/دقيقة للاتجاهات. الكاش في الذاكرة 15 دقيقة وبحد أقصى 500 مدخل، ويُحذّر اللوج عند 1500 طلب يوميًا تقريبًا.

لإضافة مزوّد جديد: نفّذ `RoutingProvider` في ملف جديد، سجّله في `RoutingModule`، واختر اسمه في `ROUTING_PROVIDER`؛ لا حاجة لتغيير الـ controller أو تطبيق Flutter.

متغيرات البيئة: `ORS_API_KEY` (سري على Railway فقط)، `ROUTING_PROVIDER`، `ROUTING_BBOX` بصيغة `minLat,minLng,maxLat,maxLng` (الافتراضي يغطي مصر والمناطق المجاورة).

## Motorbike photo and vehicle catalog

`CaptainProfile.vehiclePhotoDocument` is a new document slot (`PENDING_UPLOAD` by default), uploaded and served with the same constraints and protected endpoints as the other captain documents. It is required only when approving an application whose current status is `PENDING` or `REJECTED`; `ACTIVE` and `SUSPENDED` captains are never blocked by it. Existing hand-typed `vehicleMake`/`vehicleModel` values are preserved: the UI opens them behind "Other" and the API keeps them as sanitized free text.

The brand/model list is edited in one place only: `packages/shared/vehicle-catalog.json`. After changing it, regenerate the API, admin and mobile copies:

```sh
node packages/shared/generate-vehicle-catalog.mjs
npm run test:catalog
```

The drift test fails if any generated file no longer matches the JSON source. Only well-known models are listed; every brand also offers "Other" with a free-text field. The API accepts catalog values (canonicalized) or sanitized free text, capped at 60 characters for make and 80 for model.

Applying the new column to an existing database requires one migration (normally handled by `npm run start:railway` on deploy):

```sh
cd apps/api
npx prisma migrate deploy
```

## Captain wallet backfill

كل مندوب جديد يُنشأ له `Wallet` برصيد `0` داخل نفس `prisma.user.create` (تسجيل بريد وGoogle). الحسابات القديمة قد تكون بلا صف محفظة؛ أصلحها يدويًا مرة واحدة على البيئة المعنية:

```sh
cd apps/api
npm run wallets:backfill-captains
```

السكربت `prisma/backfill-captain-wallets.ts` idempotent: يستهدف المندوبين الذين `wallet: null` فقط، ويستخدم `createMany({ skipDuplicates: true })`، ويطبع عدّادًا فقط دون أي بيانات حساسة. لا يُشغّل تلقائيًا ولا يغيّر الرصيد الموجود.

## Trip-alert FCM

`FirebaseService` يهيّئ Admin SDK فور ضبط `FIREBASE_SERVICE_ACCOUNT_PATH` أو `FIREBASE_SERVICE_ACCOUNT_JSON`، مستقلاً عن `CHAT_ENABLED`. المسار يُستخدم أولًا، والمتغير JSON بديل مناسب لـ Railway؛ يُحوّل `\\n` النصية في `private_key` إلى أسطر حقيقية قبل `cert`. الشات يبقى محكومًا بـ `CHAT_ENABLED` في `ChatService`/`FirebaseController`، و`FIREBASE_DATABASE_URL` مطلوب فقط عندما يكون الشات مفعّلاً. إن غابت البيانات أو كانت غير صالحة، يُسجّل تحذير واحد وتُتخطى الإشعارات دون إفشال إنشاء الطلب. اللوج يسجّل فقط `source=path|env-json` و`stage=read|parse|cert` دون أي محتوى أو توكن.

على Railway API اضبط المتغيرات التالية فقط (إما ملف JSON مُحمّل كـ secret file، أو متغير JSON سري؛ لا يُخزّن أي منهما في Git):

- `FIREBASE_SERVICE_ACCOUNT_PATH` — مسار ملف service-account المُحمّل (أولوية أولى).
- `FIREBASE_SERVICE_ACCOUNT_JSON` — محتوى JSON كمتغير سري بديل على Railway عند غياب المسار.
- `FIREBASE_DATABASE_URL` — مطلوب فقط مع `CHAT_ENABLED=true`.
- `CHAT_ENABLED` — اختياري، افتراضي `false`، لا يؤثر على FCM.

بعد إنشاء طلب ابحث في لوج الـ API عن:
`Trip alert summary order=<id> totalCandidates=.. skippedInactive=.. skippedNoToken=.. skippedOffline=.. skippedWallet=.. skippedRadius=.. notified=..`
وعند الإرسال الناجح عن `Trip alert sent to captain ..`، أو `Firebase Admin SDK not initialized; skipping push notification` عند غياب الإعداد، أو `Firebase Admin SDK initialization failed source=.. stage=..` عند فشل التهيئة.

على جهاز المندوب: حالة الحساب `ACTIVE`، متصل (`isOnline=true`)، رصيد المحفظة لا يقل عن `minimumWalletBalance`، داخل نطاق `serviceRadiusKm`، إذن الإشعارات ممنوح، والتوكن مسجّل عبر `/captains/me/fcm-token`. قناة Android `trip_alerts_v2` تُنشأ من جديد عند إقلاع التطبيق لضمان صوت `trip_alert_sound`.

تنبيه الطلب الجديد يُرسل الآن **data-only** (بدون كتلة `notification`) بأولوية Android عالية و`ttl` يساوي مدة العرض (`TRIP_ALERT_TTL_SECONDS = 30` ثانية، مطابقة لعدّاد الشاشة). التطبيق هو من يبني الإشعار المحلي على قناة `trip_alerts_v2` مع `additionalFlags=[4]` (FLAG_INSISTENT) و`timeoutAfter` = مدة العرض، فيتكرر الصوت/الاهتزاز حتى القبول أو الإلغاء أو انتهاء المهلة. في المقدمة يتولى `TripAlertLoop` تكرار النغمة الأصلية والاهتزاز، ويتوقف فورًا عند القبول/التخطي/انتهاء العدّاد/اختفاء الطلب من القائمة/الخروج من الشاشة/الانتقال للخلفية. إشعار الإلغاء `trip_cancel` أصبح data-only أيضًا كي يوقظ معالج الخلفية ويلغي الإشعار المحلي بنفس المعرّف المشتق من رقم الطلب.

قيود الأجهزة: التكرار أثناء إغلاق التطبيق يعتمد على سماح النظام بالرسائل عالية الأولوية؛ قد تؤخر «تحسينات البطارية» أو وضع توفير الطاقة وصول الرسالة أو تقطع الصوت، كما قد يمنع Android 14+ وPlay سياسة `fullScreenIntent` (لذلك لا يُستخدم هنا). على iOS لا يوقظ data-only التطبيق المغلق، لذا يبقى الاعتماد على مدة الإشعار وفتح التطبيق لإلغائه. عند فتح التطبيق تُلغى كل إشعارات العروض القديمة تلقائيًا.

- **سبب التلف:** أدّى انقطاع التيار الكهربائي (حدث Windows Kernel-Power 41 بتاريخ 2026-10-17 08:32:50) إلى عدم تفريغ المخازن المؤقتة للملفات، فتحوّل محتوى `apps/mobile/lib/screens.dart` (92935 بايت) و `apps/mobile/test/captain_documents_test.dart` (7236 بايت) إلى أصفار (NUL) بالكامل. تمّت الاستعادة بنجاح من لقطات opencode المخزّنة في مستودع snapshot كـ git blob.
- **الوقاية:** تفعيل الحفظ التلقائي للمحرر، وتكرار عمل `git commit` على فرع feature بدل ترك تغييرات كبيرة غير مثبّتة، والتحقّق من `git status` قبل إغلاق الجهاز.

### Multi-device delivery

إرسال تنبيه الطلب الجديد و`trip_cancel` يقرأ الآن كل صفوف `DeviceToken` الخاصة بالكابتن (توكنات فريدة بعد trim وdedupe)، ويرسل لكل جهاز على حدة. لا يُستخدم `CaptainProfile.fcmToken` إلا عند عدم وجود أي صف `DeviceToken` لهذا الكابتن، وسبب `NO_DEVICE_TOKEN` يُحسب من المصدرين معًا. إذا رفض FCM توكنًا (`UNREGISTERED`/`INVALID_ARGUMENT`/`registration-token-not-registered`) يُحذف ذلك التوكن فقط من `DeviceToken` ومن الحقل القديم إن كان مطابقًا، بينما تكمل بقية الأجهزة. لا تُطبع التوكنات في اللوج.

### Captain notification diagnostics

بطاقة «تشخيص الإشعارات» في الملف الشخصي تجمع إذن الإشعارات، تسجيل الرمز على الخادم، وحالة النظام الأصلية (`notificationHealth`: وجود قناة `trip_alerts_v2` وأهميتها وصوتها، وضع عدم الإزعاج، تقييد البطارية) في حالة واحدة «تعمل/لا تعمل مع السبب». زر الاختبار يشغّل نفس `TripAlertLoop` الحقيقي ويظهر «تم تشغيل الصوت» أو «فشل: السبب». آخر 10 أحداث تُخزَّن محليًا في `SharedPreferences` عبر `TripAlertEventLog` (الوقت، نوع الرسالة، foreground/background/terminated، هل ظهر إشعار محلي، هل بدأ الصوت، سبب الفشل) دون order id أو user id أو device token؛ أي نص يشبه توكنًا يُحجب قبل التخزين.

## الإغلاق التلقائي بعد التسليم وحقول المندوب العامة

بعد `DELIVERED` ينتظر الخادم تأكيد العميل. إن لم يؤكد، تُغلق الطلب تلقائيًا بعد `ORDER_AUTO_COMPLETE_MINUTES` (افتراضي 120 دقيقة) عبر مهمة الجدولة الدقيقة نفسها. لا حاجة لأي migration أو عمود جديد.

- `ORDER_AUTO_COMPLETE_MINUTES` — عدد دقائق موجب. القيمة الفارغة أو غير الرقمية أو `<= 0` تعود إلى 120، فلا يوجد إغلاق فوري بالخطأ. تُقرأ عند كل دورة جدولة.
- العملية idempotent: تحديث مشروط بـ `status=DELIVERED` و `deliveredAt` قبل الحد، لذلك يفوز تأكيد العميل المتزامن مرة واحدة فقط.
- الأثر مطابق لتأكيد العميل: `captainProfile.totalTrips += 1` مرة واحدة، حدث `DELIVERED → COMPLETED` بفاعل `SYSTEM`، إشعار للمندوب، وإغلاق الشات. لا حركة محفظة إضافية.
- يُرسل للعميل أيضًا إشعار «تم إغلاق رحلتك تلقائيًا» in-app ونفسه push FCM إلى كل أجهزته المسجّلة (`FcmService.notifyUser`، وحذف التوكنات غير الصالحة).

`GET /orders/:id` يعيد للعميل مالك الطلب بعد القبول حقل `captain` العام فقط: `id`, `name`, `phone`, `rating`, `vehicleType`, `vehicleMake`, `vehicleModel`, `profilePhotoUrl`. الصورة تُخدَّم عبر `GET /orders/:id/captain/photo` بعد التحقق من ملكية الطلب، ومن أن الملف صورة داخل مجلد هذا المندوب فقط (لا PDF ولا `..`)، مع `Cache-Control: private`. `profilePhotoUrl` مسار نسبي `/orders/:id/captain/photo`، ويُبنى رابطًا مطلقًا إذا ضُبط `PUBLIC_API_URL`؛ ولا تُستخدم ترويسات host أو `x-forwarded-*` بعد الآن.

رقم هاتف المندوب يظهر للعميل فقط أثناء الحالات النشطة `ACCEPTED`, `ARRIVED_AT_PICKUP`, `PICKED_UP`, `ON_THE_WAY`, `DELIVERED`، ويصبح `null` في `COMPLETED` و`CANCELLED`. المندوب نفسه والمدير يرون الرقم دائمًا.

إثبات الصورة في `POST /orders/:id/proof/pickup|delivery`: صورة التسليم اختيارية لكل الفئات (تُتحقق وتُحفظ إن أُرسلت، ويُسجَّل صف إثبات `DELIVERY` بلا مسار صورة إن غابت)، وصورة الاستلام إلزامية فقط لفئتي `PURCHASES` و`FOOD` (فاتورة المندوب) واختيارية لبقية الفئات. الملف يجب أن يكون JPEG/PNG/WebP حقيقيًا حسب magic bytes (الحد 5 MB). التخطي المباشر بالـ PATCH إلى `PICKED_UP` مرفوض بـ 422 فقط للفئات المشمولة، وإلى `DELIVERED` مرفوض دائمًا لصالح مسار إثبات التسليم. العميل صاحب الطلب يقرأ الفاتورة عبر `GET /orders/:id/proof/pickup` و`GET /orders/:id/proof/pickup/photo` (ملكية صارمة للعميل صاحب الطلب).

الإعداد على Railway: أضف `PUBLIC_API_URL` (مثال `https://waslny-orders-production.up.railway.app/api/v1`) و`ORDER_AUTO_COMPLETE_MINUTES` إن رغبت بقيمة غير 120، ثم أعد النشر. لو تُرك `PUBLIC_API_URL` فارغًا يعيد الخادم المسار النسبي ويعتمد التطبيق على `API_BASE_URL` في حلّه. لا تشغّل أي migration لهذه الدفعة.

```sh
cd apps/api
npm run build
npx jest src/orders/orders.service.spec.ts src/orders/orders.scheduler.spec.ts src/orders/order-flow-phase2.spec.ts src/orders/orders.controller.spec.ts src/firebase/fcm.service.spec.ts --runInBand
# Railway start command (unchanged): prisma migrate deploy && node dist/src/main.js
```

## تأجيل: دخول جوجل

إعداد دخول Google مؤجل. عند استئناف العمل:

1. افتح Google Cloud Console واختر المشروع المرتبط بتطبيق Wasalny. من **IAM & Admin > Settings** سجّل **Project number** وتأكد أنه رقم المشروع المقصود، لا Project ID.
2. من **Google Auth Platform > Clients** استرجع OAuth Client ID الحالي من النوع **Web application**. إذا لم يكن موجودًا، أنشئ Web client جديدًا. لا تستخدم Client Secret في التطبيق أو في إعداد API.
3. أضف إلى **Authorized JavaScript origins** كلا العنوانين `http://localhost:5173` و`http://localhost`. لا تضف مسارات URL إلى قائمة origins.
4. من **Google Auth Platform > Audience** أضف حسابات المطورين إلى **Test users** إذا كان التطبيق في وضع Testing.
5. حدّث `GOOGLE_CLIENT_ID` في `apps/api/.env` إلى Web Client ID المختار، من دون تسجيل القيمة في logs أو إضافتها إلى Git.
6. شغّل Flutter Web مع Client ID نفسه: `flutter run -d chrome --dart-define=API_BASE_URL=http://localhost:3000/api/v1 --dart-define=GOOGLE_CLIENT_ID=<WEB_CLIENT_ID>`.
7. أعد تشغيل API وFlutter بعد تعديل الإعدادات، ثم اختبر حسابًا مسجلًا مسبقًا وحسابًا ضمن Test users. لا تشارك Client Secret أو أي token في البلاغات.

## قرار: لا ربط تلقائي لحساب Google بحساب موجود

`POST /auth/google` لا يربط `googleId` بحساب موجود بنفس البريد إذا كان لهذا الحساب كلمة مرور (`passwordHash`)، ويرفض الطلب بـ `409 EMAIL_USES_PASSWORD_LOGIN` دون كتابة أي شيء ودون إصدار جلسة. السبب: التسجيل لا يتحقق من ملكية البريد، فكان بإمكان طرف ثالث تسجيل بريد الضحية بكلمة مرور ثم ترك الضحية «يربط» Google فيبقى للمهاجم وصول بكلمة المرور (pre-hijacking). تُعرض الرسالة فقط بعد تحقق الخادم من توكن Google (`email_verified`)، فلا تكشف وجود الحساب لأي طرف غير موثّق.

الربط الآمن لاحقًا يتم من داخل الحساب بعد تسجيل الدخول بكلمة المرور (أو أي وسيلة يملكها المستخدم)، أو بعد إضافة تحقق فعلي من ملكية البريد الإلكتروني عند التسجيل؛ حينها يمكن السماح بالربط بثقة. الحسابات التي لا تملك أي وسيلة دخول أخرى (بلا كلمة مرور وبلا `googleId`) تبقى قابلة للربط لأن لا شيء يمكن للمهاجم الاستمرار به.

## Kashier webhook و Railway

مسار الـ webhook الفعلي هو `POST /api/v1/webhooks/kashier` داخل تطبيق API، ويُشغّل من Kashier كـ public endpoint لأن المصادقة تتم بتوقيع HMAC قبل أي معالجة. على Railway اضبط `KASHIER_WEBHOOK_URL` إلى `https://waslny-orders-production.up.railway.app/api/v1/webhooks/kashier` و`KASHIER_REDIRECT_URL` إلى `https://waslny-orders-production.up.railway.app/api/v1/payment-return` للرجوع إلى صفحة عامة تشرح للمستخدم أنه قد يعود للتطبيق. لا تستخدم redirect scheme مثل `myapp://` إلا إذا كان Kashier/مسار الرجوع يثبت دعم deep-link؛ التطبيق Mobile يملك مسار `/payment-redirect` على الواجهة، لكنه لا يحتاج تعديلًا في هذا الإعداد.

## Going live with Kashier

- `NODE_ENV=production`
- `KASHIER_BASE_URL=https://api.kashier.io`
- `KASHIER_MERCHANT_ID=<Live merchant ID>`
- `KASHIER_API_KEY=<Live Payment API Key>`
- `KASHIER_SECRET_KEY=<Live Secret Key>`
- `KASHIER_WEBHOOK_URL=https://waslny-orders-production.up.railway.app/api/v1/webhooks/kashier`
- `KASHIER_REDIRECT_URL=https://waslny-orders-production.up.railway.app/api/v1/payment-return`
- `KASHIER_AUTH_MERCHANT_ID=<optional multi-merchant ID>`
- `KASHIER_ALLOW_TEST_IN_PRODUCTION=false`

لا تخلط مفاتيح Test مع Live؛ مفاتيح Test تعمل فقط مع hosts الاختبار، ومفاتيح Live تعمل فقط مع hosts الـ Live. الرجوع إلى Test يكون بتغيير متغيرات Railway فقط إلى `https://test-api.kashier.io` ومفاتيح Test، مع إبقاء `.env` المحلي كما هو.

بعد النشر نفّذ شحن مبلغ صغير، وتأكد من وصول webhook واحد فقط، ومن تحديث الرصيد محلياً مرة واحدة فقط، ثم استرداد المبلغ وفق لوحة Kashier.

## Deploy admin on Railway

أنشئ خدمة Railway منفصلة مع **Root Directory** = `apps/admin`. الخدمة static Vite/React، وتستخدم `apps/admin/railway.json`: الأمر `npm install --include=dev --workspaces=false && npm run build` للبناء و`npm start` للتشغيل؛ خادم `sirv` يقدّم `dist` مع SPA fallback ويستمع على `0.0.0.0:$PORT`.

اضبط متغير Railway `VITE_API_URL=https://waslny-orders-production.up.railway.app/api/v1` قبل البناء؛ Vite يضمّنه في bundle وقت build، لذلك أعد النشر عند تغييره. هذا المتغير public فقط، ولا تضع فيه أسراراً أو مفاتيح. القيمة المحلية الافتراضية `http://localhost:3000/api/v1` تعمل في development فقط. واجهة المسارات تتحقق من الوصول عبر `/admin/dashboard` المحمي بـJWT ودور `ADMIN`، والـ API يفرض الحماية نفسه على كل endpoint إداري.

بعد إنشاء خدمة الأدمن، أضف origin العام الخاص بها إلى `CORS_ORIGINS` في خدمة API (أو استخدم `CLIENT_ORIGIN` إذا كان origin واحداً فقط)؛ وإلا سيمنع المتصفح طلبات الأدمن إلى API بسبب CORS.

## Building and distributing the Android APK

لا تنشئ keystore داخل المستودع. أنشئ واحداً محلياً بقيمك الخاصة، ولا تشارك كلمات المرور:

```sh
keytool -genkeypair -v -keystore apps/mobile/android/app/upload-keystore.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```

انسخ `apps/mobile/android/key.properties.example` إلى `apps/mobile/android/key.properties`، ثم املأ `storeFile=app/upload-keystore.jks` و`storePassword=<store-password>` و`keyAlias=<key-alias>` و`keyPassword=<key-password>`. الملف وملفات keystore مستثناة من Git؛ بناء release يرفض الإكمال إذا كانت الخصائص أو ملف keystore ناقصة، ولا يستخدم debug signing.

ابنِ APK منفصلاً لكل ABI أو APK شاملاً، مع إمكانية تجاوز عنوان API:

```sh
cd apps/mobile
flutter build apk --release --split-per-abi
flutter build apk --release --dart-define=API_BASE_URL=https://waslny-orders-production.up.railway.app/api/v1
```

عنوان Railway أعلاه هو الافتراضي للـ release؛ كل override في release يجب أن يكون HTTPS وغير loopback. التطوير يبقى على `localhost` للويب و`10.0.2.2` لمحاكي Android. زد `version` في `pubspec.yaml` عند كل إصدار، خصوصاً `versionCode` بعد علامة `+`. استخدم دائماً keystore وalias نفسيهما للتحديثات اللاحقة؛ فقدانه يمنع تحديث التطبيق المثبت بنفس `applicationId`.

استخرج SHA-1 وSHA-256 من شهادة التوقيع ثم أضفهما إلى إعدادات Android OAuth في Google Cloud/Firebase:

```sh
keytool -list -v -keystore apps/mobile/android/app/upload-keystore.jks -alias <key-alias>
```

تحقق يدوياً أن `google-services.json` يطابق تطبيق Android ذي `applicationId` الحالي ومشروع Firebase المقصود. ملف Firebase المحلي الموجود مستثنى من Git؛ لا تضعه أو مفاتيح/كلمات مرور التوقيع في مستودع عام.
