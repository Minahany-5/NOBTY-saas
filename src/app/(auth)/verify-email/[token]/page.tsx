import Link from "next/link";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { authTokens, users } from "@/db/schema";
import { sha256 } from "@/lib/security";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";

export const metadata = { title: "Verify your email" };

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await resolveLocale();
  const t = translator(locale);

  let ok = false;
  try {
    const [record] = await db
      .select({ id: authTokens.id, userId: authTokens.userId })
      .from(authTokens)
      .where(
        and(
          eq(authTokens.tokenHash, sha256(token)),
          eq(authTokens.kind, "verify_email"),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (record) {
      await db.transaction(async (tx) => {
        await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, record.userId));
        await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, record.id));
      });
      ok = true;
    }
  } catch {
    ok = false;
  }

  return (
    <div className="card card-pad text-center">
      <h1 className="text-xl font-semibold tracking-tight">{t("auth.verify.title")}</h1>
      <div className={`alert mt-4 ${ok ? "alert-success" : "alert-error"}`}>
        {ok ? t("auth.verify.done") : t("auth.verify.invalid")}
      </div>
      <Link href={ok ? "/dashboard" : "/login"} className="btn btn-primary mt-5 w-full">
        {ok ? t("nav.dashboard") : t("nav.login")}
      </Link>
    </div>
  );
}
