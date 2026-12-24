import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { getAuthContext } from "@/lib/tenant";
import { homeFor } from "@/lib/redirects";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { RegisterForm } from "@/components/auth-forms";

export const metadata = { title: "Create your business" };

export default async function RegisterPage() {
  const locale = await resolveLocale();
  const t = translator(locale);
  const user = await getSessionUser();
  if (user) {
    const ctx = await getAuthContext();
    redirect(homeFor({ role: user.role, hasBusiness: Boolean(ctx) }));
  }

  return (
    <div className="card card-pad">
      <h1 className="text-xl font-semibold tracking-tight">{t("auth.register.title")}</h1>
      <p className="mt-1 text-sm muted">{t("auth.register.subtitle")}</p>

      <div className="mt-6">
        <RegisterForm locale={locale} />
      </div>

      <p className="mt-6 text-center text-sm muted">
        {t("auth.register.haveAccount")}{" "}
        <Link href="/login" className="font-semibold" style={{ color: "var(--brand)" }}>
          {t("nav.login")}
        </Link>
      </p>
    </div>
  );
}
