# دليل النشر

دليل عملي لنشر NOBTY على Supabase + Vercel. كل الأوامر تُنفَّذ من جذر المشروع.

---

## ١. قاعدة البيانات (Supabase)

1. أنشئ مشروعاً جديداً واختر أقرب منطقة (مثلاً `eu-central-1` لأوروبا/مصر).
2. من **Project Settings → Database** انسخ:
   - **Connection pooling → Transaction pooler** (منفذ `6543`) — هذا هو الرابط الذي
     يستخدمه التطبيق.
   - **Direct connection** (منفذ `5432`) — يُستخدم للترحيل فقط.
3. شغّل الترحيل من جهاز يملك اتصالاً مباشراً بقاعدة البيانات:

```bash
export DATABASE_URL="postgresql://postgres.<ref>:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require"
node scripts/migrate.mjs
```

يطبّق السكربت ملفات `drizzle/*.sql` بالترتيب داخل معاملة لكل ملف، ويسجّلها في جدول
`_nobty_migrations`، لذلك إعادة تشغيله آمنة.

تحقّق:

```sql
select count(*) from pg_tables where schemaname = 'public';        -- 19
select count(*) from pg_tables where schemaname = 'public' and rowsecurity;  -- 19
select conname from pg_constraint where conname = 'appointments_no_staff_overlap';
```

> إن لم تتوفر إضافة `btree_gist` فسيتم تخطّي قيد منع التعارض، ويبقى القفل الاستشاري داخل
> المعاملة هو خط الدفاع الأول.

---

## ٢. المتغيّرات على Vercel

أضفها في **Project → Settings → Environment Variables** على بيئة **Production** فقط:

| الاسم | مثال | ملاحظات |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://postgres.<ref>:<pwd>@aws-1-<region>.pooler.supabase.com:6543/postgres?sslmode=require` | Transaction pooler. **لا تخمّن رقم العنقود**: انسخ الرابط من لوحة Supabase. مشروع هذا المستودع على `aws-1-eu-central-1`. |
| `DATABASE_POOL_MAX` | `3` | لا ترفعه فوق 5 على Serverless. |
| `APP_URL` | `https://nobty.example.com` | يُستخدم في الروابط والـ QR. لا تعتمد على ترويسة `Host`. |
| `SUPER_ADMIN_EMAIL` | `you@example.com` | حساب مالك المنصّة. |
| `SUPER_ADMIN_PASSWORD` | كلمة مرور ١٢+ حرفاً | تُستخدم لإنشاء الحساب أول مرة فقط. |
| `CRON_SECRET` | سلسلة عشوائية طويلة | يُقارَن بشكل آمن زمنياً. |
| `DENY_FRAMING` | `1` | يمنع التضمين داخل iframe. |
| `NOTIFICATION_SCHEDULER` | `1` | يُخفي تحذير «لا يوجد مجدول». |

اختيارية: `RESEND_*`، `WHATSAPP_*`، `AI_*` — راجع `docs/INTEGRATIONS.md`.

**لا** تضع `SEED_DEMO_DATA=true` في الإنتاج، ولا تنسخ أسرار الإنتاج إلى بيئة Preview.

---

## ٣. النشر

```bash
vercel link          # اربط المستودع بمشروع Vercel
vercel --prod        # أول نشر
```

أو اربط مستودع GitHub من لوحة Vercel ودع كل دفع إلى الفرع الرئيسي ينشر تلقائياً.

بعد النشر:

```bash
curl -s https://<domain>/api/health
# {"ok":true,"db":true,"time":"…","version":"…"}
```

إن ظهر `{"ok":false}` فالمشكلة في `DATABASE_URL` أو أن الترحيل لم يُشغَّل.

---

## ٤. حماية النشر (Deployment Protection) — خطوة يسهل نسيانها

مشاريع Vercel الجديدة تُنشأ مع **Vercel Authentication** على كل النطاقات ما عدا النطاقات
المخصّصة. النتيجة: نطاق `*.vercel.app` يطلب تسجيل دخول Vercel، ولن يستطيع أي عميل فتح صفحة
الحجز.

الحل: **Project → Settings → Deployment Protection → Vercel Authentication → Disabled**
(أو اربط نطاقاً مخصّصاً، فالنطاقات المخصّصة لا تتأثر بهذا الإعداد).

تحقّق من الخارج بعد التعديل:

```bash
curl -sI https://<domain>/api/health | head -1     # HTTP/2 200
```

---

## ٥. النطاق المخصّص

1. في Vercel: **Settings → Domains → Add**، ثم أضف سجل `A` أو `CNAME` كما يطلب.
2. حدّث `APP_URL` إلى النطاق الجديد ثم **أعد النشر** (المتغيّرات تُثبَّت وقت النشر).
3. أعد توليد رموز QR المطبوعة، لأنها تحتوي الرابط الكامل.

---

## ٦. المجدول

`vercel.json` يعلن مهمة يومية على `/api/cron/notifications` (أقصى تكرار على خطة Hobby).
لتذكيرات تصِل قبل الموعد بساعة، وجّه مجدولاً خارجياً (cron-job.org أو GitHub Actions) إلى
نفس الرابط كل ٥–١٠ دقائق مع الترويسة:

```
Authorization: Bearer <CRON_SECRET>
```

---

## ٧. بعد النشر

1. ادخل بحساب `SUPER_ADMIN_EMAIL` وغيّر كلمة المرور من **الإعدادات**.
2. أنشئ الباقة الأولى من `/admin/plans` (مثلاً: أساسية، ٣ مستخدمين، ٩٩٩ ج.م/شهر).
3. أنشئ نشاطاً واحداً للتجربة من `/onboarding`، وتحقق من:
   - صفحة الحجز العامة `/b/<slug>` تعمل،
   - حجز نفس الموعد مرتين لنفس الموظف يُرفض برسالة واضحة،
   - رمز QR للطابور يعمل من `/q/<slug>`،
   - `/dashboard/queue` يعرض الدور الجديد.
4. أعد قراءة `privacy` و`terms` مع مستشار قانوني قبل التسويق — النصّان مسوّدة.

```bash
npm run verify          # typecheck + lint + build + فحص أسرار
node scripts/preflight.mjs
```
