# دليل إعداد ونشر خادم ترخيص «الصادق» مجاناً على Cloudflare (من متصفح الهاتف فقط)

يعمل هذا الدليل على **الخطة المجانية بالكامل** لـ Cloudflare Workers + Cloudflare D1، ومن متصفح **Chrome على هاتف Android** دون حاسوب أو أوامر Terminal.

---

## أين تُحفظ المفاتيح والأسرار؟ (قواعد الأمان)
1. **أسرار التوقيع والإدارة تُحفظ داخل Cloudflare Dashboard فقط** (تحت `Settings -> Variables and Secrets` كـ **Secret** مشفّر)، ولا تدخل GitHub أو كود التطبيق نهائياً:
   - `LICENSE_ED25519_PRIVATE_KEY`: المفتاح الخاص Ed25519.
   - `ACTIVATOR_ADMIN_TOKEN`: رمز الإدارة السري لمُفعِّل الصادق.
   - `ALLOWED_ORIGINS`: رابط واجهة «مُفعِّل الصادق» على الويب (بدون `/` في النهاية).
2. **في GitHub Actions (للنشر من الهاتف فقط)** نضع فقط صلاحية النشر لـ Cloudflare:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_D1_DATABASE_ID`
3. **في تطبيق الزبون / APK** نضع فقط المتغيرات العامة (`VITE_LICENSE_PUBLIC_KEY`، `VITE_LICENSE_API_URL`، `VITE_SUPPORT_WHATSAPP`).

---

## الخطوة 1: إنشاء قاعدة بيانات Cloudflare D1 (مجانية)
1. افتح `https://dash.cloudflare.com` في متصفح Chrome على هاتفك وسجّل الدخول (أو أنشئ حساباً مجانياً بدون بطاقة بنكية).
2. من القائمة الجانبية افتح **Storage & Databases** ثم **D1 SQL Database**.
3. اضغط **Create Database**، واكتب الاسم الدقيق التالي:
   `alsadiq-licenses-db`
4. بعد الإنشاء، انسخ قيمة **Database ID** الظاهرة في صفحة القاعدة واحفظها.

---

## الخطوة 2: إنشاء API Token خاص بالنشر على Cloudflare
1. في Cloudflare Dashboard اضغط أيقونة الملف الشخصي أعلى اليمين -> **My Profile** -> **API Tokens**.
2. اضغط **Create Token** ثم اختر قالب **Edit Cloudflare Workers** (Use template).
3. في قسم Permissions تأكد من وجود:
   - `Account -> Workers Scripts -> Edit`
   - `Account -> D1 -> Edit`
   - `Account -> Account Settings -> Read`
4. أنشئ التوكن وانسخه (`CLOUDFLARE_API_TOKEN`)، كما ستجد `Account ID` في الصفحة الرئيسية للوحة Workers & Pages (`CLOUDFLARE_ACCOUNT_ID`).

---

## الخطوة 3: النشر بضغطة زر من الهاتف عبر GitHub Actions
1. افتح مستودع المشروع في GitHub من متصفح الهاتف -> **Settings** -> **Secrets and variables** -> **Actions**.
2. أضف هذه الأسرار الثلاثة فقط:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_D1_DATABASE_ID` (قيمة Database ID من الخطوة 1)
3. افتح تبويب **Actions** في GitHub -> اختر **Deploy Al-Sadiq License Worker (Cloudflare)** -> اضغط **Run workflow**.
4. سيتولى GitHub تلقائياً إنشاء الجداول الخمسة في D1 من مجلد `migrations/` ونشر الـ Worker مجاناً مع الحفاظ على أي أسرار في Cloudflare (`--keep-vars`).

*(بديل مباشر من لوحة Cloudflare: يمكنك ربط المستودع من **Workers & Pages -> Create -> Connect to Git** مع وضع `database_id` في `wrangler.jsonc` وتنفيذ محتوى `migrations/0001_init.sql` داخل تبويب **Console** في D1).*

---

## الخطوة 4: إضافة أسرار التوقيع في لوحة Cloudflare
1. في Cloudflare Dashboard افتح **Workers & Pages** ثم ادخل إلى **`alsadiq-license-worker`**.
2. افتح **Settings** -> **Variables and Secrets** -> اضغط **Add**.
3. أضف كل متغير مع اختيار نوعه **Secret** (مشفّر):
   - `LICENSE_ED25519_PRIVATE_KEY` = قيمة المفتاح الخاص (سطر Base64 المولّد من هاتفك).
   - `ACTIVATOR_ADMIN_TOKEN` = قيمة رمز الإدارة السري.
   - `ALLOWED_ORIGINS` = رابط واجهة مُفعّل الصادق على الويب.
4. اضغط **Save and Deploy**.

---

## الخطوة 5: التحقق السريع من عمل الخادم
- افتح رابط الـ Worker الذي ظهر لك في Cloudflare (مثال: `https://alsadiq-license-worker.<اسمك>.workers.dev/api/licenses/health`) في متصفح الهاتف.
- يجب أن يظهر لك رد JSON يحتوي على:
  `"ok": true`, `"storage": "cloudflare-d1"`, `"privateKeyConfigured": true`, `"adminTokenConfigured": true`.
