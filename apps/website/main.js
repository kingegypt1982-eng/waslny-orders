/* ==========================================================================
   Waslny Orders — landing page behaviour
   - Bilingual content (AR default / EN) with RTL ↔ LTR switching
   - Sticky header, mobile navigation, scroll reveals, active section links
   - No dependencies, no external requests.
   ========================================================================== */
(() => {
  'use strict';

  document.documentElement.classList.add('js');

  const STORAGE_KEY = 'waslny-lang';
  const DEFAULT_LANG = 'ar';

  /* ------------------------------ dictionary ----------------------------- */
  const DICT = {
    ar: {
      'meta.title': 'وصلني أوردر | توصيل الأوراق والخامات والمستلزمات في مصر',
      'meta.description': 'وصلني أوردر منصة توصيل تربط العملاء بالمندوبين لنقل الأوراق والمستندات والمشتريات، مع إنشاء الطلب ومتابعة حالته داخل التطبيق.',
      'meta.imageAlt': 'مندوب وصلني أوردر على دراجة نارية بحقيبة التوصيل في المدينة',
      'meta.titlePrivacy': 'سياسة الخصوصية | وصلني أوردر',
      'meta.descPrivacy': 'سياسة خصوصية وصلني أوردر: البيانات التي نعالجها، مزودو الاستضافة، والأذونات، وطريقة طلب الوصول أو التصحيح أو الحذف.',
      'meta.titleDelete': 'طلب حذف الحساب | وصلني أوردر',
      'meta.descDelete': 'خطوات طلب حذف حساب وصلني أوردر والبيانات المرتبطة به عبر البريد الإلكتروني المسجل في التطبيق.',
      'meta.titleTerms': 'شروط الاستخدام | وصلني أوردر',
      'meta.descTerms': 'شروط استخدام منصة وصلني أوردر: الحساب والأدوار، إنشاء الطلبات والتسعير، المدفوعات والمحفظة، وحدود المسؤولية.',
      'meta.title404': 'الصفحة غير موجودة | وصلني أوردر',
      'meta.desc404': 'الصفحة المطلوبة غير موجودة في موقع وصلني أوردر.',

      'a11y.skip': 'تخطي إلى المحتوى',
      'a11y.logoAlt': 'شعار وصلني أوردر',
      'a11y.mainNav': 'التنقل الرئيسي',
      'a11y.langSwitch': 'تبديل اللغة إلى الإنجليزية',
      'a11y.openMenu': 'فتح القائمة',
      'a11y.closeMenu': 'إغلاق القائمة',
      'a11y.footerNav': 'أقسام الصفحة',
      'a11y.footerLegal': 'روابط قانونية',
      'a11y.docNav': 'أقسام المستند',

      'brand.name': 'وصلني أوردر',

      'nav.home': 'الرئيسية',
      'nav.services': 'خدماتنا',
      'nav.how': 'كيف تعمل الخدمة؟',
      'nav.couriers': 'للمندوبين',
      'nav.faq': 'الأسئلة الشائعة',
      'nav.contact': 'تواصل معنا',
      'nav.download': 'تحميل التطبيق',

      'hero.eyebrow': 'خدمة توصيل متعددة الأغراض في مصر',
      'hero.title': 'احتياجاتك توصل بسهولة وأمان',
      'hero.desc': 'مع وصلني أوردر، اطلب مندوبك لنقل الأوراق والخامات والمستلزمات وطلباتك من مكان إلى آخر بسهولة.',
      'hero.cta1': 'اطلب توصيل',
      'hero.cta2': 'انضم كمندوب',
      'hero.ctaDownload': 'تحميل التطبيق',
      'hero.chip1': 'متابعة الطلب حتى الاستلام',
      'hero.chip2': 'تتبع حالة الطلب خطوة بخطوة',
      'hero.chip3': 'دعم وتذاكر داخل التطبيق',
      'hero.imageAlt': 'مندوب وصلني أوردر على دراجة نارية يحمل حقيبة التوصيل في المدينة',
      'hero.badge1': 'قبل المندوب طلبك',
      'hero.badge2': 'في الطريق إلى التسليم',

      'services.eyebrow': 'خدماتنا',
      'services.title': 'نوصل ما تحتاجه من مكان إلى آخر',
      'services.desc': 'أربع فئات تغطي احتياجات العمل والمشاريع والطلبات الشخصية، ينفذها مندوبون عبر التطبيق.',
      'services.s1.title': 'توصيل الأوراق والمستندات',
      'services.s1.desc': 'نقل العقود والمستندات والمعاملات بين المكاتب والأماكن بوضوح وتتبّع كامل.',
      'services.s2.title': 'نقل الخامات',
      'services.s2.desc': 'اطلب نقل الخامات والمواد من المورد أو المصنع إلى موقع عملك بتحديد واضح لنقطتي الاستلام والتسليم.',
      'services.s3.title': 'توصيل مستلزمات العمل',
      'services.s3.desc': 'أدوات ومستلزمات وقطع غيار ومعدات يحتاجها عملك، تصل إلى موقعك دون تعطيل اليوم.',
      'services.s4.title': 'نقل المشتريات والطلبات',
      'services.s4.desc': 'استلم مشترياتك وطلباتك من أي مكان آخر في المدينة عبر مندوب يوصلك بها إلى بابك.',

      'how.eyebrow': 'كيف تعمل الخدمة؟',
      'how.title': 'أربع خطوات من الطلب إلى الاستلام',
      'how.desc': 'نفس النظام يجمع العميل والمندوب في تطبيق واحد، تسجّل فيه بحسب دورك.',
      'how.s1.title': 'افتح التطبيق',
      'how.s1.desc': 'سجّل دخولك كعميل أو كمندوب في ثوانٍ وابدأ.',
      'how.s2.title': 'حدد مكان الاستلام والتسليم',
      'how.s2.desc': 'أضف نقطة الاستلام ونقطة التسليم ووصف الشحنة وفئتها.',
      'how.s3.title': 'استقبل قبول المندوب للطلب',
      'how.s3.desc': 'يصل طلبك للمندوبين المتاحين ويقبله منهم واحد لتنفيذها.',
      'how.s4.title': 'تابع عملية التوصيل حتى الاستلام',
      'how.s4.desc': 'شاهد حالة الطلب وموقع المندوب حتى وصول الشحنة لمستلمها.',

      'benefits.eyebrow': 'مميزات العملاء',
      'benefits.title': 'كل ما تحتاجه لمتابعة طلبك',
      'benefits.desc': 'مزايا موجودة داخل تطبيق وصلني أوردر اليوم، لا وعوداً لاحقة.',
      'benefits.b1.title': 'سهولة إنشاء الطلب',
      'benefits.b1.desc': 'نموذج واضح: نقطة الاستلام والتسليم، وصف الشحنة، الفئة، وبيانات المستلم.',
      'benefits.b2.title': 'متابعة الطلب',
      'benefits.b2.desc': 'شاشة تتبع تعرض حالة الطلب وأحداثها خطوة بخطوة حتى التسليم.',
      'benefits.b3.title': 'معرفة حالة المندوب',
      'benefits.b3.desc': 'تعرف متى قبل المندوب الطلب ووصل إلى مكان الاستلام وتحرك حتى التسليم.',
      'benefits.b4.title': 'تفاصيل الرحلة والتسليم',
      'benefits.b4.desc': 'تراجع حالة الطلب وحالة المندوب وتأكيدات التسليم من شاشة واحدة، دون معلومات دفع للعملاء غير مؤكدة.',
      'benefits.b5.title': 'سهولة التواصل',
      'benefits.b5.desc': 'محادثة مرتبطة بالطلب عند تفعيلها، وتذاكر دعم يتابعها فريق الإدارة.',
      'benefits.imageAlt': 'مندوب وصلني أوردر ينفّذ طلب توصيل في المدينة',
      'benefits.badge': 'تتبع الطلب حتى الاستلام',

      'couriers.eyebrow': 'للمندوبين',
      'couriers.title': 'انضم إلى فريق وصلني أوردر',
      'couriers.desc': 'سجل كمندوب وابدأ استقبال طلبات التوصيل من خلال التطبيق.',
      'couriers.p1': 'استقبل الطلبات المتاحة من موقعك',
      'couriers.p2': 'تحكّم في حالة التوفر من التطبيق',
      'couriers.p3': 'تابع عمليات محفظتك بشفافية',
      'couriers.cta': 'انضم كمندوب',
      'couriers.note': 'تتم مراجعة طلبات الانضمام من فريق الإدارة قبل تفعيل حساب المندوب.',
      'couriers.stepsEyebrow': 'خطوات الانضمام كمندوب',
      'couriers.stepsTitle': 'من التسجيل إلى مراجعة الحساب',
      'couriers.step1Title': 'حمّل التطبيق',
      'couriers.step1Desc': 'ثبّت التطبيق واختر إنشاء حساب بمهمة مندوب.',
      'couriers.step2Title': 'اختر مندوب عند التسجيل',
      'couriers.step2Desc': 'أدخل بيانات الحساب والمركبة الأساسية المطلوبة في النموذج.',
      'couriers.step3Title': 'ارفع المستندات المطلوبة',
      'couriers.step3Desc': 'وجه وظهر الرقم القومي، صورة شخصية، وجه وظهر رخصة القيادة، رخصة المركبة وجهًا وظهرًا، وصورة الموتوسيكل عند الطلب. أدخل رقم الرخصة ورقم اللوحة وبيانات المركبة.',
      'couriers.step4Title': 'تراجَع من الإدارة',
      'couriers.step4Desc': 'تراجع الإدارة بياناتك ومستنداتك، وقد تطلب استكمالها أو تعديلها قبل التفعيل.',
      'couriers.step5Title': 'ابدأ بعد تفعيل الحساب',
      'couriers.step5Desc': 'عند الموافقة، يمكنك استخدام شاشة المندوب واستقبال الطلبات المتاحة وفق شروط التطبيق.',

      'download.eyebrow': 'تحميل التطبيق',
      'download.title': 'حمّل وصلني أوردر وابدأ التوصيل',
      'download.desc': 'تطبيق واحد للعميل والمندوب. نعمل على إتاحة التطبيق عبر Google Play في أقرب وقت.',
      'download.badgeSmall': 'قريباً على',
      'download.badgeBig': 'Google Play',
      'download.mainButton': 'تحميل التطبيق لأندرويد',
      'download.note': 'بعد التحميل، قد يعرض جهازك تنبيهات الحماية؛ أكمل فقط إذا تعرفت على التطبيق والملف.',
      'download.install1': 'السماح بالتثبيت من هذا المصدر.',
      'download.install2': 'فتح ملف التثبيت الذي تم تحميله على الجهاز.',
      'download.install3': 'اتّباع تنبيه Google Play Protect إن ظهر، والتحقق قبل المتابعة.',
      'download.qrAlt': 'رمز QR لفتح رابط تحميل تطبيق وصلني أوردر',
      'download.qrCaption': 'امسح الرمز لفتح رابط التحميل',
      'download.errorTitle': 'تعذر تحميل التطبيق حاليًا',
      'download.errorDesc': 'التنزيل غير متاح مؤقتًا. حاول مرة أخرى لاحقًا.',
      'download.errorHome': 'العودة إلى الصفحة الرئيسية',
      'screens.eyebrow': 'من داخل التطبيق',
      'screens.title': 'لقطات من التطبيق',
      'screens.imageAlt': 'لقطة شاشة من تطبيق وصلني أوردر',
      'video.eyebrow': 'فيديو تعريفي',
      'video.title': 'شاهد وصلني أوردر أثناء العمل',
      'video.desc': 'جولة سريعة توضح إنشاء الطلب ومتابعته حتى التسليم.',
      'video.aria': 'فيديو تعريفي بتطبيق وصلني أوردر',
      'video.fallback': 'متصفحك لا يدعم تشغيل الفيديو.',
      'faq.eyebrow': 'إجابات سريعة',
      'faq.title': 'الأسئلة الشائعة',
      'faq.desc': 'معلومات مختصرة عن التسجيل والطلبات والحساب.',
      'faq.q1': 'كيف أسجل كعميل أو مندوب؟',
      'faq.a1': 'افتح التطبيق واختر نوع الحساب عند التسجيل. يتوفر أيضًا تسجيل الدخول عبر Google.',
      'faq.q2': 'كيف أتابع طلبي؟',
      'faq.a2': 'افتح الطلب من سجل الطلبات لمشاهدة حالته ومعلوماته في شاشة التتبع.',
      'faq.q3': 'كيف أتواصل مع الدعم؟',
      'faq.a3': 'أرسل رسالة إلى البريد الرسمي الظاهر في صفحة التواصل.',
      'faq.q4': 'كيف أحذف حسابي؟',
      'faq.a4': 'أرسل طلب الحذف من بريد التسجيل إلى بريد الدعم وفق الخطوات في',
      'faq.deleteLink': 'صفحة حذف الحساب',
      'faq.q5': 'هل يمكنني إلغاء الطلب؟',
      'faq.a5': 'يسمح النظام للعميل بالإلغاء قبل استلام الشحنة. بعد تسجيل الاستلام لا يتيح الإلغاء للعميل.',
      'faq.q6': 'كيف تتم مراجعة حساب المندوب؟',
      'faq.a6': 'يرفع المندوب بياناته ومستنداته المطلوبة، ثم تراجعها الإدارة قبل تفعيل الحساب.',
      'faq.q7': 'ما مستندات المندوب المطلوبة؟',
      'faq.a7': 'تشمل وجه وظهر بطاقة الرقم القومي، صورة شخصية، وجه وظهر رخصة القيادة، ومستند المركبة من الوجهين، مع صورة للموتوسيكل عند طلبها.',

      'contact.eyebrow': 'تواصل معنا',
      'contact.title': 'نسعد بسؤالك أو ملاحظتك',
      'contact.desc': 'اختر الطريقة الأنسب للتواصل مع فريق وصلني أوردر.',
      'contact.emailTitle': 'البريد الإلكتروني',
      'contact.emailHint': 'للاستفسارات وطلبات الدعم والخصوصية',
      'contact.waTitle': 'واتساب',
      'contact.waBtn': 'تواصل عبر واتساب',
      'contact.pendingHint': 'يتوفر الرقم عند إضافته من لوحة الإدارة.',
      'contact.socialTitle': 'تابعنا',
      'contact.socialHint': 'تظهر الحسابات الرسمية عند إضافتها من لوحة الإدارة.',
      'contact.fbAria': 'فيسبوك',
      'contact.igAria': 'إنستجرام',
      'contact.ttAria': 'تيك توك',

      'join.eyebrow': 'اختر طريقك',
      'join.title': 'ابدأ كعميل أو انضم كمندوب',
      'join.desc': 'حمّل التطبيق وأكمل التسجيل من داخله، أو اترك بياناتك هنا ليتواصل معك الفريق.',
      'join.clientsTitle': 'للعملاء',
      'join.clientsCardTitle': 'اطلب مندوبك من التطبيق',
      'join.clientsDesc': 'اطلب مندوباً لنقل الأوراق والمستندات والخامات ومستلزمات العمل والمشتريات، وتابع حالة الطلب داخل التطبيق.',
      'join.clientsF1': 'إنشاء الطلب بتحديد مكان الاستلام والتسليم ووصف الشحنة.',
      'join.clientsF2': 'متابعة حالة الطلب خطوة بخطوة حتى الاستلام.',
      'join.clientsF3': 'تذاكر دعم داخل التطبيق عند الحاجة.',
      'join.clientsCta': 'حمّل التطبيق',
      'join.couriersTitle': 'للمناديب',
      'join.couriersCardTitle': 'سجّل كمندوب وارفع مستنداتك',
      'join.couriersDesc': 'سجّل كمندوب من التطبيق، وارفع مستنداتك، ثم انتظر مراجعة الإدارة قبل تفعيل الحساب.',
      'join.couriersF1': 'استقبال الطلبات المتاحة أثناء تفعيل حالة التوفر.',
      'join.couriersF2': 'رفع مستندات الحساب والمركبة من التطبيق.',
      'join.couriersF3': 'متابعة عمليات المحفظة وسجلها.',
      'join.couriersCta': 'حمّل وسجّل كمندوب',

      'lead.formTitle': 'اطلب تواصلاً',
      'lead.formHint': 'اترك بياناتك وسيتواصل معك الفريق. التسجيل النهائي يتم داخل التطبيق.',
      'lead.name': 'الاسم',
      'lead.phone': 'رقم الهاتف',
      'lead.city': 'المدينة',
      'lead.vehicle': 'نوع المركبة',
      'lead.vehicleChoose': 'اختر نوع المركبة',
      'lead.vehicleBike': 'دراجة هوائية',
      'lead.vehicleMotorcycle': 'دراجة نارية',
      'lead.vehicleCar': 'سيارة',
      'lead.vehicleOther': 'أخرى',
      'lead.notes': 'ملاحظات',
      'lead.consent': 'أوافق على معالجة بياناتي للتواصل معي وفق',
      'lead.privacyLink': 'سياسة الخصوصية',
      'lead.submit': 'إرسال الطلب',
      'lead.sending': 'جارٍ الإرسال…',
      'lead.success': 'تم استلام طلبك. سيتواصل معك الفريق قريباً.',
      'lead.errorValidation': 'راجع البيانات المدخلة وحاول مرة أخرى.',
      'lead.errorRate': 'عدد المحاولات كبير. حاول مرة أخرى بعد قليل.',
      'lead.errorNetwork': 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.',
      'lead.errorGeneric': 'تعذر إرسال الطلب. حاول مرة أخرى.',

      'links.title': 'وصلني أوردر',
      'links.desc': 'توصيل الأوراق والخامات ومستلزمات العمل والمشتريات داخل مصر.',
      'links.download': 'تحميل التطبيق',
      'links.courier': 'انضم كمندوب',
      'links.courierDesc': 'سجّل من التطبيق وارفع مستنداتك لمراجعة الإدارة.',
      'links.whatsapp': 'تواصل عبر واتساب',
      'links.email': 'راسلنا بالبريد',
      'meta.titleLinks': 'وصلني أوردر | روابط التحميل والتواصل',
      'meta.descLinks': 'روابط تحميل تطبيق وصلني أوردر، والانضمام كمندوب، وحسابات التواصل الرسمية.',

      'footer.desc': 'خدمة توصيل ونقل الأوراق والخامات ومستلزمات العمل والمشتريات، تربط العملاء بالمندوبين داخل مصر.',
      'footer.colSections': 'الأقسام',
      'footer.benefits': 'مميزات العملاء',
      'footer.download': 'تحميل التطبيق',
      'footer.colLegal': 'قانوني',
      'footer.privacy': 'سياسة الخصوصية',
      'footer.terms': 'شروط الاستخدام',
      'footer.delete': 'حذف الحساب',
      'footer.links': 'روابط سريعة',
      'footer.colContact': 'التواصل',
      'footer.wa': 'واتساب',
      'footer.rights': '© 2026 وصلني أوردر — جميع الحقوق محفوظة.',
      'footer.country': 'صُنع في مصر 🇪🇬',

      'doc.backHome': 'الصفحة الرئيسية',
      'doc.privacyEyebrow': 'الخصوصية والبيانات',
      'doc.privacyTitle': 'سياسة الخصوصية',
      'doc.privacyLede': 'توضح هذه الصفحة البيانات التي يعالجها تطبيق وصلني وموقعنا لتشغيل خدمات توصيل الطلبات والشحنات في مصر، والجهات التقنية التي تتعامل معها.',
      'doc.deleteTitle': 'طلب حذف الحساب والبيانات',
      'doc.deleteLede': 'إذا أردت إغلاق حسابك أو طلب حذف بياناتك المرتبطة به، أرسل طلباً إلى بريد الدعم الخاص بنا من البريد الإلكتروني المسجل في التطبيق.',
      'doc.deleteStepsTitle': 'خطوات الطلب',
      'doc.deleteWhatTitle': 'ما الذي يُحذف أو يُخفى',
      'doc.deleteKeepTitle': 'ما الذي قد نحتفظ به',
      'doc.deleteLinksTitle': 'صلات ذات صلة',
      'doc.termsEyebrow': 'الشروط والأحكام',
      'doc.termsTitle': 'شروط الاستخدام',
      'doc.termsLede': 'توضح هذه الصفحة كيف تعمل خدمة وصلني أوردر وموقعها، وما الذي يُطلب منك عند استخدام التطبيق بصفتك عميلاً أو مندوباً.',
      'doc.updated': 'آخر تحديث: 6 ديسمبر 2026',
      'doc.langAr': 'العربية',

      'e404.title': 'الصفحة غير موجودة',
      'e404.desc': 'ربما تغيّر الرابط أو حُذفت الصفحة. يمكنك العودة إلى الرئيسية أو تصفح أقسام الموقع.',
      'e404.home': 'العودة للصفحة الرئيسية',

      'toast.coming': 'قريباً — سيتم إضافة هذا الرابط لاحقاً'
    },

    en: {
      'meta.title': 'Waslny Orders | Delivery of Documents, Materials & Supplies in Egypt',
      'meta.description': 'Waslny Orders connects customers with couriers to move documents, work supplies and purchases from one place to another, with order creation and status tracking inside the app.',
      'meta.imageAlt': 'A Waslny Orders courier on a motorbike with a delivery bag in the city',
      'meta.titlePrivacy': 'Privacy Policy | Waslny Orders',
      'meta.descPrivacy': 'Waslny Orders privacy policy: the data we process, our hosting providers, permissions, and how to request access, correction or deletion.',
      'meta.titleDelete': 'Delete Your Account | Waslny Orders',
      'meta.descDelete': 'Steps to request deletion of your Waslny Orders account and its data via the email registered in the app.',
      'meta.titleTerms': 'Terms of Use | Waslny Orders',
      'meta.descTerms': 'Waslny Orders terms of use: accounts and roles, order creation and pricing, payments and wallet, and limits of liability.',
      'meta.title404': 'Page Not Found | Waslny Orders',
      'meta.desc404': 'The page you requested does not exist on the Waslny Orders website.',

      'a11y.skip': 'Skip to content',
      'a11y.logoAlt': 'Waslny Orders logo',
      'a11y.mainNav': 'Main navigation',
      'a11y.langSwitch': 'Switch language to Arabic',
      'a11y.openMenu': 'Open menu',
      'a11y.closeMenu': 'Close menu',
      'a11y.footerNav': 'Page sections',
      'a11y.footerLegal': 'Legal links',
      'a11y.docNav': 'Document sections',

      'brand.name': 'Waslny Orders',

      'nav.home': 'Home',
      'nav.services': 'Our Services',
      'nav.how': 'How It Works',
      'nav.couriers': 'For Couriers',
      'nav.faq': 'FAQ',
      'nav.download': 'Download App',
      'nav.contact': 'Contact Us',

      'hero.eyebrow': 'Multi-purpose delivery service in Egypt',
      'hero.title': 'Your deliveries arrive safely and easily',
      'hero.desc': 'With Waslny Orders, request a courier to move your documents, materials, supplies and orders from one place to another with ease.',
      'hero.cta1': 'Request a Delivery',
      'hero.cta2': 'Join as a Courier',
      'hero.ctaDownload': 'Download App',
      'hero.chip1': 'Track your order until it is received',
      'hero.chip2': 'Track order status step by step',
      'hero.chip3': 'Support and tickets inside the app',
      'hero.imageAlt': 'A Waslny Orders courier riding a motorbike with a delivery bag in the city',
      'hero.badge1': 'The courier accepted your order',
      'hero.badge2': 'On the way to delivery',

      'services.eyebrow': 'Our Services',
      'services.title': 'We move what you need, anywhere',
      'services.desc': 'Four categories covering business, project and personal needs, carried out by couriers through the app.',
      'services.s1.title': 'Documents & Paperwork',
      'services.s1.desc': 'Move contracts, documents and transactions between offices and locations with clarity and full tracking.',
      'services.s2.title': 'Raw Materials',
      'services.s2.desc': 'Order the transport of raw materials and goods from the supplier or factory to your work site, with clearly set pickup and drop-off points.',
      'services.s3.title': 'Work Supplies',
      'services.s3.desc': 'Tools, supplies, spare parts and equipment your operation needs — delivered to your site without slowing the day down.',
      'services.s4.title': 'Purchases & Orders',
      'services.s4.desc': 'Collect your purchases and orders from anywhere else in the city with a courier who brings them to your door.',

      'how.eyebrow': 'How It Works',
      'how.title': 'Four steps from request to receipt',
      'how.desc': 'One system brings the customer and the courier together in a single app — you sign up for your role.',
      'how.s1.title': 'Open the app',
      'how.s1.desc': 'Sign in as a customer or a courier in seconds and start.',
      'how.s2.title': 'Set pickup and drop-off',
      'how.s2.desc': 'Add the pickup point, the drop-off point, the shipment description and its category.',
      'how.s3.title': 'Wait for the courier to accept',
      'how.s3.desc': 'Your request reaches the available couriers and one of them accepts it.',
      'how.s4.title': 'Follow it until it is received',
      'how.s4.desc': 'Watch the order status and the courier location until the shipment reaches its recipient.',

      'benefits.eyebrow': 'Customer Benefits',
      'benefits.title': 'Everything you need to follow your order',
      'benefits.desc': 'Features that exist inside the Waslny Orders app today, not promises for later.',
      'benefits.b1.title': 'Easy order creation',
      'benefits.b1.desc': 'A clear form: pickup and drop-off points, shipment description, category and recipient details.',
      'benefits.b2.title': 'Order tracking',
      'benefits.b2.desc': 'A tracking screen showing the order status and events step by step until delivery.',
      'benefits.b3.title': 'Know the courier status',
      'benefits.b3.desc': 'See when the courier accepted the order, reached pickup and moved toward delivery.',
      'benefits.b4.title': 'Trip and delivery details',
      'benefits.b4.desc': 'Review the order and courier status and delivery confirmations in one place; no unconfirmed customer-payment claim is made.',
      'benefits.b5.title': 'Easy communication',
      'benefits.b5.desc': 'Order-linked chat when it is enabled, plus support tickets handled by the admin team.',
      'benefits.imageAlt': 'A Waslny Orders courier carrying out a delivery in the city',
      'benefits.badge': 'Track the order until it is received',

      'couriers.eyebrow': 'For Couriers',
      'couriers.title': 'Join the Waslny Orders team',
      'couriers.desc': 'Register as a courier and start receiving delivery requests through the app.',
      'couriers.p1': 'Accept requests available near you',
      'couriers.p2': 'Control your availability from the app',
      'couriers.p3': 'Follow your wallet transactions transparently',
      'couriers.cta': 'Join as a Courier',
      'couriers.note': 'Joining requests are reviewed by the admin team before a courier account is activated.',
      'couriers.stepsEyebrow': 'Courier joining steps',
      'couriers.stepsTitle': 'From registration to account review',
      'couriers.step1Title': 'Download the app',
      'couriers.step1Desc': 'Install the app and choose to create a courier account.',
      'couriers.step2Title': 'Choose courier at registration',
      'couriers.step2Desc': 'Enter the account and basic vehicle details required by the form.',
      'couriers.step3Title': 'Upload the required documents',
      'couriers.step3Desc': 'Front and back of the national ID, a personal photo, front and back of the driving licence, front and back of the vehicle registration, and a motorbike photo when required. Enter the licence number, plate number and vehicle details.',
      'couriers.step4Title': 'Wait for admin review',
      'couriers.step4Desc': 'The admin team reviews your details and documents and may ask you to complete or correct them before activation.',
      'couriers.step5Title': 'Start after approval',
      'couriers.step5Desc': 'Once approved, use the courier screen and receive available requests according to the app policies.',

      'download.eyebrow': 'Get the App',
      'download.title': 'Download Waslny Orders and start delivering',
      'download.desc': 'One app for the customer and the courier. We are working on making it available on Google Play soon.',
      'download.badgeSmall': 'Coming soon to',
      'download.badgeBig': 'Google Play',
      'download.mainButton': 'Download the Android App',
      'download.note': 'Your device may show a protection warning after download; continue only if you recognize the app and file.',
      'download.install1': 'Allow installation from this source.',
      'download.install2': 'Open the downloaded installation file on your device.',
      'download.install3': 'Follow the Google Play Protect prompt if it appears and verify before continuing.',
      'download.qrAlt': 'QR code that opens the Waslny Orders app download link',
      'download.qrCaption': 'Scan the code to open the download link',
      'download.errorTitle': 'The app cannot be downloaded right now',
      'download.errorDesc': 'The download is temporarily unavailable. Please try again later.',
      'download.errorHome': 'Return to the home page',
      'screens.eyebrow': 'Inside the app',
      'screens.title': 'App screenshots',
      'screens.imageAlt': 'Screenshot from the Waslny Orders app',
      'video.eyebrow': 'Promo video',
      'video.title': 'See Waslny Orders in action',
      'video.desc': 'A quick look at creating an order and following it through delivery.',
      'video.aria': 'Waslny Orders promo video',
      'video.fallback': 'Your browser cannot play this video.',
      'faq.eyebrow': 'Quick answers',
      'faq.title': 'Frequently asked questions',
      'faq.desc': 'Short answers about registration, orders and accounts.',
      'faq.q1': 'How do I register as a customer or courier?',
      'faq.a1': 'Open the app and choose an account type during registration. Google sign-in is also available.',
      'faq.q2': 'How do I track my order?',
      'faq.a2': 'Open the order from order history to see its status and details on the tracking screen.',
      'faq.q3': 'How do I contact support?',
      'faq.a3': 'Email the official support address shown on the contact page.',
      'faq.q4': 'How do I delete my account?',
      'faq.a4': 'Send a deletion request from your registered email to support using the steps on the',
      'faq.deleteLink': 'account deletion page',
      'faq.q5': 'Can I cancel an order?',
      'faq.a5': 'The system lets customers cancel before pickup. Customer cancellation is unavailable once pickup is recorded.',
      'faq.q6': 'How is a courier account reviewed?',
      'faq.a6': 'The courier submits their details and required documents, which the admin team reviews before activation.',
      'faq.q7': 'Which documents does a courier need?',
      'faq.a7': 'They include both sides of the national ID, a personal photo, both sides of the driving licence and vehicle registration, and a motorbike photo when requested.',

      'contact.eyebrow': 'Contact Us',
      'contact.title': 'We are happy to hear from you',
      'contact.desc': 'Choose the way that suits you to reach the Waslny Orders team.',
      'contact.emailTitle': 'Email',
      'contact.emailHint': 'For enquiries, support and privacy requests',
      'contact.waTitle': 'WhatsApp',
      'contact.waBtn': 'Contact us on WhatsApp',
      'contact.pendingHint': 'The number appears once it is set in the admin panel.',
      'contact.socialTitle': 'Follow us',
      'contact.socialHint': 'Official accounts appear once they are set in the admin panel.',
      'contact.fbAria': 'Facebook',
      'contact.igAria': 'Instagram',
      'contact.ttAria': 'TikTok',

      'join.eyebrow': 'Choose your path',
      'join.title': 'Start as a customer or join as a courier',
      'join.desc': 'Download the app and finish registration inside it, or leave your details here and the team will reach out.',
      'join.clientsTitle': 'For customers',
      'join.clientsCardTitle': 'Request your courier in the app',
      'join.clientsDesc': 'Request a courier to move documents, materials, work supplies and purchases, and follow the order inside the app.',
      'join.clientsF1': 'Create an order with a pickup point, a drop-off point and a shipment description.',
      'join.clientsF2': 'Follow the order status step by step until it is received.',
      'join.clientsF3': 'Support tickets inside the app when needed.',
      'join.clientsCta': 'Download the app',
      'join.couriersTitle': 'For couriers',
      'join.couriersCardTitle': 'Register as a courier and upload your documents',
      'join.couriersDesc': 'Register as a courier in the app, upload your documents, then wait for admin review before the account is activated.',
      'join.couriersF1': 'Receive available requests while your availability is on.',
      'join.couriersF2': 'Upload account and vehicle documents from the app.',
      'join.couriersF3': 'Follow your wallet transactions and history.',
      'join.couriersCta': 'Download and register',

      'lead.formTitle': 'Request a callback',
      'lead.formHint': 'Leave your details and the team will contact you. Final registration happens inside the app.',
      'lead.name': 'Name',
      'lead.phone': 'Phone number',
      'lead.city': 'City',
      'lead.vehicle': 'Vehicle type',
      'lead.vehicleChoose': 'Choose a vehicle type',
      'lead.vehicleBike': 'Bicycle',
      'lead.vehicleMotorcycle': 'Motorcycle',
      'lead.vehicleCar': 'Car',
      'lead.vehicleOther': 'Other',
      'lead.notes': 'Notes',
      'lead.consent': 'I agree to my details being used to contact me under the',
      'lead.privacyLink': 'privacy policy',
      'lead.submit': 'Send request',
      'lead.sending': 'Sending…',
      'lead.success': 'Your request was received. The team will contact you soon.',
      'lead.errorValidation': 'Please check the entered details and try again.',
      'lead.errorRate': 'Too many attempts. Please try again shortly.',
      'lead.errorNetwork': 'Could not reach the server. Check your connection and try again.',
      'lead.errorGeneric': 'The request could not be sent. Please try again.',

      'links.title': 'Waslny Orders',
      'links.desc': 'Delivery of documents, materials, work supplies and purchases across Egypt.',
      'links.download': 'Download the app',
      'links.courier': 'Join as a courier',
      'links.courierDesc': 'Register in the app and upload your documents for admin review.',
      'links.whatsapp': 'Contact us on WhatsApp',
      'links.email': 'Email us',
      'meta.titleLinks': 'Waslny Orders | Download and contact links',
      'meta.descLinks': 'Download links for the Waslny Orders app, courier registration and official social accounts.',

      'footer.desc': 'A delivery service moving documents, raw materials, work supplies and purchases, connecting customers with couriers across Egypt.',
      'footer.colSections': 'Sections',
      'footer.benefits': 'Customer benefits',
      'footer.download': 'Get the app',
      'footer.colLegal': 'Legal',
      'footer.privacy': 'Privacy Policy',
      'footer.terms': 'Terms of Use',
      'footer.delete': 'Delete Account',
      'footer.links': 'Quick links',
      'footer.colContact': 'Contact',
      'footer.wa': 'WhatsApp',
      'footer.rights': '© 2026 Waslny Orders — All rights reserved.',
      'footer.country': 'Made in Egypt 🇪🇬',

      'doc.backHome': 'Home page',
      'doc.privacyEyebrow': 'Privacy & Data',
      'doc.privacyTitle': 'Privacy Policy',
      'doc.privacyLede': 'This page explains the data processed by the Waslny app and website to run delivery services in Egypt, and the technical providers involved.',
      'doc.deleteTitle': 'Delete your account and data',
      'doc.deleteLede': 'To close your account or request deletion of its data, email our support address from the email registered in the app.',
      'doc.deleteStepsTitle': 'How to request deletion',
      'doc.deleteWhatTitle': 'What is deleted or anonymised',
      'doc.deleteKeepTitle': 'What we may retain',
      'doc.deleteLinksTitle': 'Related links',
      'doc.termsEyebrow': 'Terms & Conditions',
      'doc.termsTitle': 'Terms of Use',
      'doc.termsLede': 'This page explains how the Waslny Orders service and website work, and what is expected of you when you use the app as a customer or a courier.',
      'doc.updated': 'Last updated: 6 December 2026',
      'doc.langAr': 'العربية',

      'e404.title': 'Page not found',
      'e404.desc': 'The link may have changed or the page was removed. You can go back to the home page or browse the site sections.',
      'e404.home': 'Back to the home page',

      'toast.coming': 'Coming soon — this link will be added later'
    }
  };

  /* ------------------------------- helpers ------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const store = {
    get() {
      try { return window.localStorage.getItem(STORAGE_KEY); } catch (_) { return null; }
    },
    set(value) {
      try { window.localStorage.setItem(STORAGE_KEY, value); } catch (_) { /* ignore */ }
    }
  };

  const readStoredLang = () => (store.get() === 'en' ? 'en' : DEFAULT_LANG);

  /** Social/SEO metadata keys for the current document. */
  function pageMetaKeys() {
    const page = location.pathname.replace(/\/+$/, '').replace(/\.html$/, '');
    if (page.endsWith('/privacy')) return ['meta.titlePrivacy', 'meta.descPrivacy'];
    if (page.endsWith('/terms')) return ['meta.titleTerms', 'meta.descTerms'];
    if (page.endsWith('/delete-account')) return ['meta.titleDelete', 'meta.descDelete'];
    if (page.endsWith('/links')) return ['meta.titleLinks', 'meta.descLinks'];
    return ['meta.title', 'meta.description'];
  }

  /* ---------------------------- language switch -------------------------- */
  function applyLang(lang) {
    const dict = DICT[lang] || DICT[DEFAULT_LANG];
    const isAr = (dict === DICT.ar);

    document.documentElement.lang = isAr ? 'ar' : 'en';
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';

    $$('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (Object.prototype.hasOwnProperty.call(dict, key)) el.textContent = dict[key];
    });

    $$('[data-i18n-attr]').forEach((el) => {
      const parts = (el.getAttribute('data-i18n-attr') || '').trim().split(/\s+/);
      const attr = parts[0];
      const key = parts.slice(1).join(' ');
      if (attr && key && Object.prototype.hasOwnProperty.call(dict, key)) {
        el.setAttribute(attr, dict[key]);
      }
    });

    // Social meta tags follow the active language and the current page.
    const [titleKey, descriptionKey] = pageMetaKeys();
    const pageTitle = dict[titleKey] || dict['meta.title'];
    const pageDescription = dict[descriptionKey] || dict['meta.description'];
    setMeta('property', 'og:title', pageTitle);
    setMeta('property', 'og:description', pageDescription);
    setMeta('name', 'twitter:title', pageTitle);
    setMeta('name', 'twitter:description', pageDescription);
    setMeta('name', 'description', pageDescription);
    updateFaqJsonLd(dict);

    $$('[data-lang-opt]').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-lang-opt') === (isAr ? 'ar' : 'en'));
    });

    const burger = $('#navBurger');
    if (burger) {
      burger.setAttribute('aria-label', dict[burger.getAttribute('aria-expanded') === 'true'
        ? 'a11y.closeMenu' : 'a11y.openMenu']);
    }

    document.documentElement.setAttribute('data-lang', isAr ? 'ar' : 'en');
  }

  function setMeta(attr, name, content) {
    if (!content) return;
    const el = document.head.querySelector(`meta[${attr}="${name}"]`);
    if (el) el.setAttribute('content', content);
  }

  function updateFaqJsonLd(dict) {
    const script = $('#faqJsonLd');
    if (!script) return;
    const questions = [];
    for (let index = 1; index <= 7; index += 1) {
      questions.push({
        '@type': 'Question',
        name: dict[`faq.q${index}`],
        acceptedAnswer: { '@type': 'Answer', text: dict[`faq.a${index}`] }
      });
    }
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: questions
    });
  }

  function currentLang() {
    return document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : DEFAULT_LANG;
  }

  function toggleLang() {
    const next = currentLang() === 'ar' ? 'en' : 'ar';
    store.set(next);
    applyLang(next);
    document.dispatchEvent(new CustomEvent('langchange', { detail: { lang: next } }));
  }

  /* -------------------------------- toast ------------------------------- */
  let toastTimer = 0;
  function showToast(message) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-show'), 3200);
  }

  /* ------------------------------ header -------------------------------- */
  function initHeader() {
    const header = $('#siteHeader');
    if (!header) return;
    const onScroll = () => header.classList.toggle('is-stuck', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* --------------------------- mobile nav ------------------------------- */
  function initNav() {
    const burger = $('#navBurger');
    const nav = $('#mainNav');
    if (!burger || !nav) return;

    const setOpen = (open) => {
      nav.classList.toggle('is-open', open);
      burger.setAttribute('aria-expanded', String(open));
      const dict = DICT[currentLang()];
      burger.setAttribute('aria-label', dict[open ? 'a11y.closeMenu' : 'a11y.openMenu']);
    };

    burger.addEventListener('click', () => setOpen(burger.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
    window.addEventListener('resize', () => { if (window.innerWidth > 940) setOpen(false); });
  }

  /* --------------------------- active section --------------------------- */
  function initActiveLinks() {
    if (!('IntersectionObserver' in window)) return;
    const links = $$('.main-nav a[href^="#"]');
    if (!links.length) return;

    const map = new Map();
    links.forEach((link) => {
      const id = link.getAttribute('href').slice(1);
      const section = document.getElementById(id);
      if (section) map.set(section, link);
    });

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        links.forEach((l) => l.classList.remove('is-active'));
        const link = map.get(entry.target);
        if (link) link.classList.add('is-active');
      });
    }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });

    map.forEach((_, section) => observer.observe(section));
  }

  /* ---------------------------- reveal on scroll ------------------------ */
  function initReveal() {
    const items = $$('[data-reveal]');
    if (!items.length) return;
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const observer = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });

    items.forEach((el) => observer.observe(el));
  }

  function readJsonScript(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || 'null');
    } catch (_) {
      return null;
    }
  }

  function initScreenshots() {
    // The server builds the manifest from the files that actually exist, so
    // the page never probes for missing screenshots or renders broken cards.
    const manifest = readJsonScript('screensJson');
    if (!Array.isArray(manifest) || !manifest.length) return;
    const shots = manifest.filter((shot) => shot
      && typeof shot.src === 'string'
      && shot.src.startsWith('/assets/screens/')
      && Number(shot.width) > 0
      && Number(shot.height) > 0);
    if (!shots.length) return;

    const section = document.createElement('section');
    section.className = 'app-screens section section-soft';
    section.id = 'app-screens';
    section.setAttribute('aria-labelledby', 'screensTitle');
    const container = document.createElement('div');
    container.className = 'container';
    const header = document.createElement('header');
    header.className = 'section-head';
    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.dataset.i18n = 'screens.eyebrow';
    const title = document.createElement('h2');
    title.id = 'screensTitle';
    title.dataset.i18n = 'screens.title';
    header.append(eyebrow, title);
    const gallery = document.createElement('div');
    gallery.className = 'screens-gallery';
    container.append(header, gallery);
    section.append(container);

    for (const shot of shots) {
      const image = document.createElement('img');
      image.src = shot.src;
      image.width = Number(shot.width);
      image.height = Number(shot.height);
      image.loading = 'lazy';
      image.decoding = 'async';
      image.dataset.i18nAttr = 'alt screens.imageAlt';
      const figure = document.createElement('figure');
      figure.append(image);
      gallery.append(figure);
    }
    const faq = $('#faq');
    if (faq) faq.before(section);
    else $('main')?.append(section);
    applyLang(DICT[currentLang()]);
  }

  function initPromoVideo() {
    // Optional video: rendered only when the server supplied an approved,
    // validated HTTPS URL. The poster is a local, self-hosted image.
    const config = readJsonScript('promoVideoJson');
    const url = config && typeof config.url === 'string' ? config.url : '';
    if (!url) return;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return;
    }
    if (parsed.protocol !== 'https:') return;

    const section = document.createElement('section');
    section.className = 'app-video section';
    section.id = 'app-video';
    section.setAttribute('aria-labelledby', 'videoTitle');
    const container = document.createElement('div');
    container.className = 'container';
    const header = document.createElement('header');
    header.className = 'section-head';
    const eyebrow = document.createElement('p');
    eyebrow.className = 'eyebrow';
    eyebrow.dataset.i18n = 'video.eyebrow';
    const title = document.createElement('h2');
    title.id = 'videoTitle';
    title.dataset.i18n = 'video.title';
    const description = document.createElement('p');
    description.className = 'section-desc';
    description.dataset.i18n = 'video.desc';
    header.append(eyebrow, title, description);

    const figure = document.createElement('figure');
    figure.className = 'app-video-frame';
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.setAttribute('controlslist', 'nodownload');
    video.dataset.i18nAttr = 'aria-label video.aria';
    if (config.poster && typeof config.poster === 'string' && config.poster.startsWith('/')) {
      video.poster = config.poster;
    }
    const source = document.createElement('source');
    source.src = url;
    const extension = parsed.pathname.toLowerCase();
    if (extension.endsWith('.mp4')) source.type = 'video/mp4';
    else if (extension.endsWith('.webm')) source.type = 'video/webm';
    const fallback = document.createElement('p');
    fallback.className = 'app-video-fallback';
    fallback.dataset.i18n = 'video.fallback';
    video.append(source, fallback);
    figure.append(video);
    container.append(header, figure);
    section.append(container);

    const faq = $('#faq');
    if (faq) faq.before(section);
    else $('main')?.append(section);
    applyLang(DICT[currentLang()]);
  }

  /* --------------------------- coming soon ----------------------------- */
  function initComingSoon() {
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-coming-soon]');
      if (!el) return;
      e.preventDefault();
      showToast(DICT[currentLang()]['toast.coming']);
    });
  }

  /* ------------------------- site config & links ------------------------ */
  function readSiteConfig() {
    const el = $('#siteConfig');
    if (!el) return { apiBaseUrl: '', settings: {} };
    try {
      const parsed = JSON.parse(el.textContent || '{}');
      return {
        apiBaseUrl: typeof parsed.apiBaseUrl === 'string'
          ? parsed.apiBaseUrl.replace(/\/+$/, '')
          : '',
        settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}
      };
    } catch (_) {
      return { apiBaseUrl: '', settings: {} };
    }
  }

  function isHttpsUrl(value) {
    try {
      return new URL(value).protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  function initSiteLinks() {
    const config = readSiteConfig();
    const settings = config.settings;
    const socialUrls = [];

    $$('[data-social]').forEach((el) => {
      const key = el.getAttribute('data-social');
      const url = settings[`${key}Url`];
      if (!url || !isHttpsUrl(url)) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.setAttribute('href', url);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
      socialUrls.push(url);
    });

    const whatsappNumber = String(settings.whatsappNumber || '').replace(/\D/g, '');
    $$('[data-whatsapp]').forEach((el) => {
      if (whatsappNumber.length < 8 || whatsappNumber.length > 15) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.setAttribute('href', `https://wa.me/${whatsappNumber}`);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    });

    const supportEmail = typeof settings.supportEmail === 'string' ? settings.supportEmail.trim() : '';
    if (supportEmail) {
      $$('[data-support-email]').forEach((el) => {
        el.setAttribute('href', `mailto:${supportEmail}`);
      });
      $$('[data-support-email-text]').forEach((el) => {
        el.textContent = supportEmail;
      });
    }

    if (socialUrls.length) {
      $$('script[type="application/ld+json"]').forEach((script) => {
        try {
          const schema = JSON.parse(script.textContent || '{}');
          if (schema['@type'] !== 'Organization') return;
          schema.sameAs = [...new Set([...(schema.sameAs || []), ...socialUrls])];
          script.textContent = JSON.stringify(schema);
        } catch (_) { /* leave malformed JSON-LD alone */ }
      });
    }
  }

  /* ------------------------------ lead forms ---------------------------- */
  function initLeadForms() {
    const forms = $$('form[data-lead-form]');
    if (!forms.length) return;
    const config = readSiteConfig();
    const dict = () => DICT[currentLang()];

    forms.forEach((form) => {
      const status = form.querySelector('.lead-status');
      const button = form.querySelector('button[type="submit"]');

      const setStatus = (key, state) => {
        if (!status) return;
        status.textContent = key ? dict()[key] : '';
        status.dataset.state = state || '';
      };

      const finish = () => {
        form.dataset.submitting = 'false';
        form.removeAttribute('aria-busy');
        if (button) {
          button.disabled = false;
          button.textContent = dict()['lead.submit'];
        }
      };

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (form.dataset.submitting === 'true') return;

        const data = new FormData(form);
        const type = form.getAttribute('data-lead-type');
        if (!type || data.get('consent') !== 'on') {
          setStatus('lead.errorValidation', 'error');
          return;
        }
        if (!config.apiBaseUrl) {
          setStatus('lead.errorNetwork', 'error');
          return;
        }

        const payload = {
          type,
          name: String(data.get('name') || '').trim(),
          phone: String(data.get('phone') || '').trim(),
          city: String(data.get('city') || '').trim(),
          notes: String(data.get('notes') || '').trim(),
          consent: true,
          honeypot: String(data.get('honeypot') || '').trim()
        };
        const vehicleType = String(data.get('vehicleType') || '').trim();
        if (type === 'COURIER' && vehicleType) payload.vehicleType = vehicleType;

        form.dataset.submitting = 'true';
        form.setAttribute('aria-busy', 'true');
        if (button) {
          button.disabled = true;
          button.textContent = dict()['lead.sending'];
        }
        setStatus('lead.sending', 'pending');

        try {
          const response = await fetch(`${config.apiBaseUrl}/public/leads`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload)
          });

          if (response.status === 429) {
            setStatus('lead.errorRate', 'error');
          } else if (!response.ok) {
            let message = '';
            if (response.status === 400) {
              try {
                const body = await response.json();
                message = Array.isArray(body?.message) ? body.message[0] : body?.message;
              } catch (_) { /* ignore malformed error body */ }
            }
            const arabicMessage = typeof message === 'string' && /[\u0600-\u06FF]/.test(message);
            if (arabicMessage && status) {
              status.textContent = message;
              status.dataset.state = 'error';
            } else {
              setStatus(
                response.status === 400 ? 'lead.errorValidation' : 'lead.errorGeneric',
                'error'
              );
            }
          } else {
            form.reset();
            setStatus('lead.success', 'success');
          }
        } catch (_) {
          setStatus('lead.errorNetwork', 'error');
        } finally {
          finish();
        }
      });
    });
  }

  /* -------------------------------- boot -------------------------------- */
  function init() {
    applyLang(readStoredLang());
    initHeader();
    initNav();
    initActiveLinks();
    initReveal();
    initScreenshots();
    initPromoVideo();
    initComingSoon();
    initSiteLinks();
    initLeadForms();

    const toggle = $('#langToggle');
    if (toggle) toggle.addEventListener('click', toggleLang);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
