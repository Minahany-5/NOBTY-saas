import Link from "next/link";
import { resolveLocale } from "@/lib/locale";

export const metadata = { title: "Privacy policy" };

export default async function PrivacyPage() {
  const locale = await resolveLocale();
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="text-sm font-semibold">
        ← NOBTY
      </Link>
      <div className="alert alert-error mt-4">
        {locale === "ar"
          ? "مسودة — تحتاج مراجعة قانونية قبل الإطلاق."
          : "Draft — requires legal review before launch."}
      </div>
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">
        {locale === "ar" ? "سياسة الخصوصية" : "Privacy policy"}
      </h1>
      <div className="prose-nobty mt-4 space-y-4 text-sm leading-relaxed muted">
        <p>
          {locale === "ar"
            ? "نوبتي يجمع الحد الأدنى من البيانات اللازمة لتشغيل الحجوزات والطابور: اسم العميل ورقم هاتفه وبريده إن قدّمه، وتاريخ المواعيد. تُستخدم هذه البيانات لعرض المواعيد وإرسال التأكيدات والتذكيرات."
            : "NOBTY collects the minimum data needed to run bookings and queues: the customer's name, phone number, optional email, and appointment history. This data is used to show bookings and send confirmations and reminders."}
        </p>
        <p>
          {locale === "ar"
            ? "كل نشاط تجاري يرى بيانات عملائه فقط. لا نبيع البيانات ولا نشاركها مع أطراف ثالثة إلا مزودي البريد والرسائل اللازمين للتشغيل."
            : "Each business only sees its own customers' data. We never sell data and only share it with the email and messaging providers required to operate the service."}
        </p>
        <p>
          {locale === "ar"
            ? "يمكنك طلب حذف بياناتك عبر البريد support@nobty.app. نحتفظ بسجلات الفواتير للمدة التي يفرضها القانون."
            : "You can request deletion of your data at support@nobty.app. Billing records are retained for as long as the law requires."}
        </p>
      </div>
    </div>
  );
}
