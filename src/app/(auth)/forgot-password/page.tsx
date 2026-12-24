import Link from "next/link";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { ForgotForm } from "@/components/auth-forms";
import { emailDeliveryEnabled } from "@/lib/notify";

export const metadata = { title: "Reset your password" };

export default async function ForgotPasswordPage() {
  const locale = await resolveLocale();
  const t = translator(locale);
  return (
    <div className="card card-pad">
      <h1 className="text-xl font-semibold tracking-tight">{t("auth.forgot.title")}</h1>
      <p className="mt-1 text-sm muted">{t("auth.forgot.subtitle")}</p>
      {!emailDeliveryEnabled() ? (
        <p className="alert alert-warning mt-4 text-sm">{t("auth.forgot.noEmail")}</p>
      ) : null}
      <div className="mt-6">
        <ForgotForm locale={locale} />
      </div>
      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="font-medium" style={{ color: "var(--brand)" }}>
          {t("common.back")}
        </Link>
      </p>
    </div>
  );
}
