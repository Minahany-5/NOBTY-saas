import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { LoginForm } from "@/components/auth-forms";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reset?: string; signedout?: string }>;
}) {
  const locale = await resolveLocale();
  const t = translator(locale);
  const params = await searchParams;
  const user = await getSessionUser();
  if (user) redirect(user.role === "super_admin" ? "/admin" : "/dashboard");

  return (
    <div className="card card-pad">
      <h1 className="text-xl font-semibold tracking-tight">{t("auth.login.title")}</h1>
      <p className="mt-1 text-sm muted">{t("auth.login.subtitle")}</p>

      <div className="mt-6">
        <LoginForm
          locale={locale}
          next={params.next}
          reset={params.reset === "1"}
          signedOut={params.signedout === "1"}
        />
      </div>

      <p className="mt-6 text-center text-sm muted">
        {t("auth.login.noAccount")}{" "}
        <Link href="/register" className="font-semibold" style={{ color: "var(--brand)" }}>
          {t("auth.login.createAccount")}
        </Link>
      </p>
    </div>
  );
}
