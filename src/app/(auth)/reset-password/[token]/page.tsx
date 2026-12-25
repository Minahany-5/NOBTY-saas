import Link from "next/link";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { authTokens } from "@/db/schema";
import { sha256 } from "@/lib/security";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { ResetForm } from "@/components/auth-forms";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await resolveLocale();
  const t = translator(locale);

  let valid = false;
  try {
    const [row] = await db
      .select({ id: authTokens.id })
      .from(authTokens)
      .where(
        and(
          eq(authTokens.tokenHash, sha256(token)),
          eq(authTokens.kind, "reset_password"),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    valid = Boolean(row);
  } catch {
    valid = false;
  }

  return (
    <div className="card card-pad">
      <h1 className="text-xl font-semibold tracking-tight">{t("auth.reset.title")}</h1>
      {valid ? (
        <>
          <p className="mt-1 text-sm muted">{t("auth.register.passwordHint")}</p>
          <div className="mt-6">
            <ResetForm locale={locale} token={token} />
          </div>
        </>
      ) : (
        <>
          <div className="alert alert-error mt-4">{t("auth.error.expired")}</div>
          <Link href="/forgot-password" className="btn btn-secondary mt-4 w-full">
            {t("auth.forgot.submit")}
          </Link>
        </>
      )}
    </div>
  );
}
