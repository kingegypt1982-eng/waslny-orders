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
      'nav.benefits': 'المزايا',
      'nav.how': 'كيف يعمل؟',
      'nav.couriers': 'للمندوبين',
      'nav.faq': 'الأسئلة الشائعة',

      'hero.eyebrow': 'توصيل متعدد الأغراض في مصر',
      'hero.title': 'أرسل أي شيء… ويصل بأمان',
      'hero.desc': 'وصلني أوردر يوصّل الأوراق والمستندات والخامات والمستلزمات والمشتريات عبر مندوبين موثّقين، مع متابعة مباشرة لكل طلب.',
      'hero.ctaDownload': 'حمّل التطبيق',
      'hero.ctaNote': 'متاح لأندرويد — تحميل مباشر من الموقع',
      'hero.badge1': 'تتبع مباشر لحالة الطلب',

      'services.s1.title': 'توصيل الأوراق والمستندات',
      'services.s1.desc': 'نقل العقود والمستندات والمعاملات بين المكاتب والأماكن بوضوح وتتبّع كامل.',
      'services.s2.title': 'نقل الخامات',
      'services.s2.desc': 'اطلب نقل الخامات والمواد من المورد أو المصنع إلى موقع عملك بتحديد واضح لنقطتي الاستلام والتسليم.',
      'services.s3.title': 'توصيل مستلزمات العمل',
      'services.s3.desc': 'أدوات ومستلزمات وقطع غيار ومعدات يحتاجها عملك، تصل إلى موقعك دون تعطيل اليوم.',
      'services.s4.title': 'نقل المشتريات والطلبات',
      'services.s4.desc': 'استلم مشترياتك وطلباتك من أي مكان آخر في المدينة عبر مندوب يوصلك بها إلى بابك.',

      'how.eyebrow': 'كيف يعمل؟',
      'how.title': 'ثلاث خطوات فقط',
      'how.desc': 'من الطلب إلى الاستلام، كل شيء واضح وسريع داخل التطبيق.',
      'how.s1.title': 'اطلب من التطبيق',
      'how.s1.desc': 'سجّل دخولك وحدد نقطة الاستلام والتسليم ووصف الشحنة.',
      'how.s2.title': 'تابع حالة الطلب',
      'how.s2.desc': 'اعرف متى يقبل المندوب الطلب وتتابع رحلته لحظة بلحظة.',
      'how.s3.title': 'استلم بأمان',
      'how.s3.desc': 'أكّد التسليم وقيّم تجربتك من داخل التطبيق.',

      'benefits.eyebrow': 'لماذا وصلني أوردر؟',
      'benefits.title': 'كل ما تحتاجه في مكان واحد',
      'benefits.desc': 'توصيل المستندات والخامات والمستلزمات والمشتريات، مع متابعة واضحة لكل طلب داخل التطبيق.',

      'couriers.eyebrow': 'للمندوبين',
      'couriers.title': 'انضم إلى فريق وصلني أوردر',
      'couriers.desc': 'سجل كمندوب وابدأ استقبال طلبات التوصيل من خلال التطبيق.',
      'couriers.p1': 'استقبل الطلبات المتاحة من موقعك',
      'couriers.p2': 'تحكّم في حالة التوفر من التطبيق',
      'couriers.p3': 'تابع عمليات محفظتك بشفافية',
      'couriers.note': 'تتم مراجعة طلبات الانضمام من فريق الإدارة قبل تفعيل حساب المندوب.',

      'download.cta': 'حمّل التطبيق',
      'download.errorTitle': 'تعذر تحميل التطبيق حاليًا',
      'download.errorDesc': 'التنزيل غير متاح مؤقتًا. حاول مرة أخرى لاحقًا.',
      'download.errorHome': 'العودة إلى الصفحة الرئيسية',
      'screens.eyebrow': 'من داخل التطبيق',
      'screens.title': 'واجهة بسيطة لكل طلب',
      'screens.desc': 'لقطات حقيقية من تطبيق وصلني أوردر.',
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

      'qr.note': 'امسح للتحميل',
      'qr.alt': 'رمز QR لتحميل تطبيق وصلني أوردر',
      'qr.alternateText': 'رابط لتحميل صورة كود QR للطباعة',
      'contact.fbAria': 'فيسبوك',
      'contact.igAria': 'إنستجرام',
      'contact.ttAria': 'تيك توك',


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
      'nav.benefits': 'Benefits',
      'nav.how': 'How It Works',
      'nav.couriers': 'For Couriers',
      'nav.faq': 'FAQ',

      'hero.eyebrow': 'Multi-purpose delivery in Egypt',
      'hero.title': 'Send anything… it arrives safely',
      'hero.desc': 'Waslny Orders delivers documents, materials, supplies and purchases through verified couriers, with live tracking for every order.',
      'hero.ctaDownload': 'Download the app',
      'hero.ctaNote': 'Available on Android — direct download from the site',
      'hero.badge1': 'Live order tracking',

      'services.s1.title': 'Documents & Paperwork',
      'services.s1.desc': 'Move contracts, documents and transactions between offices and locations with clarity and full tracking.',
      'services.s2.title': 'Raw Materials',
      'services.s2.desc': 'Order the transport of raw materials and goods from the supplier or factory to your work site, with clearly set pickup and drop-off points.',
      'services.s3.title': 'Work Supplies',
      'services.s3.desc': 'Tools, supplies, spare parts and equipment your operation needs — delivered to your site without slowing the day down.',
      'services.s4.title': 'Purchases & Orders',
      'services.s4.desc': 'Collect your purchases and orders from anywhere else in the city with a courier who brings them to your door.',

      'how.eyebrow': 'How It Works',
      'how.title': 'Three simple steps',
      'how.desc': 'From request to receipt, everything is clear and fast inside the app.',
      'how.s1.title': 'Request in the app',
      'how.s1.desc': 'Sign in, set the pickup and drop-off points, and describe the shipment.',
      'how.s2.title': 'Track your order',
      'how.s2.desc': 'See when a courier accepts the request and follow the trip in real time.',
      'how.s3.title': 'Receive safely',
      'how.s3.desc': 'Confirm delivery and rate your experience inside the app.',

      'benefits.eyebrow': 'Why Waslny Orders?',
      'benefits.title': 'Everything you need in one place',
      'benefits.desc': 'Documents, materials, supplies and purchases — with clear tracking for every order inside the app.',

      'couriers.eyebrow': 'For Couriers',
      'couriers.title': 'Join the Waslny Orders team',
      'couriers.desc': 'Register as a courier and start receiving delivery requests through the app.',
      'couriers.p1': 'Accept requests available near you',
      'couriers.p2': 'Control your availability from the app',
      'couriers.p3': 'Follow your wallet transactions transparently',
      'couriers.note': 'Joining requests are reviewed by the admin team before a courier account is activated.',

      'download.cta': 'Download the app',
      'download.errorTitle': 'The app cannot be downloaded right now',
      'download.errorDesc': 'The download is temporarily unavailable. Please try again later.',
      'download.errorHome': 'Return to the home page',
      'screens.eyebrow': 'Inside the app',
      'screens.title': 'A simple interface for every order',
      'screens.desc': 'Real screenshots from the Waslny Orders app.',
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

      'qr.note': 'Scan to download',
      'qr.alt': 'QR code to download the Waslny Orders app',
      'qr.alternateText': 'Link to download the QR code image for printing',
      'contact.fbAria': 'Facebook',
      'contact.igAria': 'Instagram',
      'contact.ttAria': 'TikTok',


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
    // The static App Showcase section supplies the heading and the gallery;
    // this function only fills that gallery and never adds another CTA.
    const gallery = $('#screensGallery');
    if (!gallery) return;
    const manifest = readJsonScript('screensJson');
    if (!Array.isArray(manifest) || !manifest.length) return;
    // The hero already shows two real screenshots; keep the showcase free of
    // repeats so the same image never appears twice on the page.
    const heroSources = new Set($$('[data-app-shot]').map((image) => {
      try {
        return new URL(image.getAttribute('src'), location.href).pathname;
      } catch (_) {
        return '';
      }
    }));
    const shots = manifest.filter((shot) => shot
      && typeof shot.src === 'string'
      && shot.src.startsWith('/assets/screens/')
      && Number(shot.width) > 0
      && Number(shot.height) > 0
      && !heroSources.has(shot.src));
    if (!shots.length) return;

    const fragment = document.createDocumentFragment();
    for (const shot of shots) {
      const image = document.createElement('img');
      image.src = shot.src;
      image.width = Number(shot.width);
      image.height = Number(shot.height);
      image.loading = 'lazy';
      image.decoding = 'async';
      image.dataset.i18nAttr = 'alt screens.imageAlt';
      const frame = document.createElement('div');
      frame.className = 'screen-frame';
      frame.append(image);
      const figure = document.createElement('figure');
      figure.className = 'screen-card';
      figure.append(frame);
      fragment.append(figure);
    }
    gallery.replaceChildren(fragment);
    applyLang(DICT[currentLang()]);
  }

  function initPromoVideo() {
    // Optional video: rendered only when the server supplied an approved,
    // validated HTTPS URL. The poster is a local, self-hosted image. The block
    // lives inside the App Showcase so the page keeps its six-section flow.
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

    const block = document.createElement('div');
    block.className = 'app-video-block';
    block.id = 'app-video';
    block.setAttribute('aria-labelledby', 'videoTitle');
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
    block.append(header, figure);

    const showcaseContainer = $('#app-screens .container');
    if (showcaseContainer) {
      showcaseContainer.append(block);
    } else {
      const faq = $('#faq');
      if (faq) faq.before(block);
      else $('main')?.append(block);
    }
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

  /* ----------------------------- dynamic QR ------------------------------ */
  function initQr() {
    const showcase = $('#qrShowcase');
    if (!showcase) return;
    const { qrEnabled } = readSiteConfig();
    showcase.hidden = qrEnabled !== true;
    const image = showcase.querySelector('img');
    if (image) {
      image.addEventListener('error', () => {
        showcase.hidden = true;
      }, { once: true });
    }
  }

  /* ------------------------- site config & links ------------------------ */
  function readSiteConfig() {
    const el = $('#siteConfig');
    if (!el) return { apiBaseUrl: '', qrEnabled: false, settings: {} };
    try {
      const parsed = JSON.parse(el.textContent || '{}');
      return {
        apiBaseUrl: typeof parsed.apiBaseUrl === 'string'
          ? parsed.apiBaseUrl.replace(/\/+$/, '')
          : '',
        qrEnabled: parsed.qrEnabled === true,
        settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}
      };
    } catch (_) {
      return { apiBaseUrl: '', qrEnabled: false, settings: {} };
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
      el.setAttribute('rel', 'noopener noreferrer me');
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
      el.setAttribute('rel', 'noopener noreferrer me');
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
    initQr();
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
