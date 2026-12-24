import Link from "next/link";
import { resolveLocale } from "@/lib/locale";

export const metadata = { title: "Terms of service" };

export default async function TermsPage() {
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
        {locale === "ar" ? "شروط الخدمة" : "Terms of service"}
      </h1>
      <div className="prose-nobty mt-4 space-y-4 text-sm leading-relaxed muted">
        <p>
          {locale === "ar"
            ? "نوبتي منصة لإدارة الحجوزات والطابور. أنت مسؤول عن صحة بيانات نشاطك وأسعارك ومواعيد فتح الفرع، وعن الالتزام بالقوانين المحلية."
            : "NOBTY is a booking and queue management platform. You are responsible for the accuracy of your business information, prices and opening hours, and for complying with local law."}
        </p>
        <p>
          {locale === "ar"
            ? "الاشتراكات تُدفع يدويًا عبر إنستاباي أو المحفظة أو التحويل البنكي، وتُفعّل بعد التحقق. لا تُرد المبالغ المدفوعة عن فترة بدأت."
            : "Subscriptions are paid manually by InstaPay, wallet or bank transfer and activate after verification. Fees for a started period are non-refundable."}
        </p>
        <p>
          {locale === "ar"
            ? "نستهدف توفرًا عاليًا لكننا لا نضمن خدمة غير منقطعة. الحد الأقصى للمسؤولية هو قيمة الاشتراك الشهري."
            : "We aim for high availability but do not guarantee uninterrupted service. Our liability is limited to one month's subscription fee."}
        </p>
      </div>
    </div>
  );
}
