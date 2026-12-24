import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businessMembers, users } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card, PageHeader, SectionHeader } from "@/components/ui";
import { ChangePasswordForm, InviteForm, SettingsForm } from "@/components/crud-forms";
import { CopyField, SubmitButton } from "@/components/ui-client";
import { removeMemberAction, updateMemberRoleAction } from "@/actions/settings";
import { link } from "@/lib/env";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await requireAuthContext("/dashboard/settings");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const isOwner = ctx.membership.role === "owner";

  const members = await db
    .select({
      id: businessMembers.id,
      role: businessMembers.role,
      name: users.name,
      email: users.email,
      userId: users.id,
    })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(eq(businessMembers.businessId, ctx.business.id))
    .orderBy(asc(businessMembers.createdAt));

  return (
    <div>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <SectionHeader title={t("settings.profile")} subtitle={t("settings.booking")} />
          {isOwner ? (
            <SettingsForm locale={locale} business={ctx.business} />
          ) : (
            <div className="grid gap-2 text-sm muted">
              <p>
                {locale === "ar"
                  ? "فقط المالك يمكنه تعديل الإعدادات."
                  : "Only the business owner can change these settings."}
              </p>
              <p className="font-medium" style={{ color: "var(--fg)" }}>
                {ctx.business.name} · {ctx.business.timezone} · {ctx.business.currency}
              </p>
            </div>
          )}
        </Card>

        <div className="grid content-start gap-4">
          <Card>
            <SectionHeader title={t("settings.slug")} />
            <CopyField value={link(`/b/${ctx.business.slug}`)} />
            <div className="qr-card mt-3 mx-auto w-fit">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/qr?path=${encodeURIComponent(`/b/${ctx.business.slug}`)}`} alt="Booking QR" width={168} height={168} />
            </div>
            <p className="mt-2 text-center text-xs muted">{t("settings.slugHint", { slug: ctx.business.slug })}</p>
            <div className="mt-3 flex gap-2">
              <Link href={`/b/${ctx.business.slug}`} target="_blank" className="btn btn-secondary btn-sm w-full">
                {t("nav.website")}
              </Link>
              <Link href="/dashboard/queue" className="btn btn-secondary btn-sm w-full">
                {t("queue.qrTitle")}
              </Link>
            </div>
          </Card>

          <Card>
            <SectionHeader title={locale === "ar" ? "كلمة المرور" : "Password"} />
            <ChangePasswordForm locale={locale} />
          </Card>

          <Card>
            <SectionHeader title={t("settings.team")} subtitle={t("settings.teamHint")} />
            {isOwner ? <InviteForm locale={locale} /> : null}
            <ul className="mt-3 divide-y divide-[var(--border)]">
              {members.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {member.name}
                      {member.userId === ctx.user.id ? (
                        <span className="ms-1 text-[10px] muted">({locale === "ar" ? "أنت" : "you"})</span>
                      ) : null}
                    </div>
                    <div className="truncate text-xs muted" dir="ltr">
                      {member.email}
                    </div>
                  </div>
                  {isOwner && member.role !== "owner" ? (
                    <div className="flex items-center gap-1">
                      <form action={updateMemberRoleAction} className="flex items-center gap-1">
                        <input type="hidden" name="memberId" value={member.id} />
                        <select name="role" defaultValue={member.role} className="select w-24 py-1 text-xs">
                          <option value="staff">{locale === "ar" ? "موظف" : "Staff"}</option>
                          <option value="manager">{locale === "ar" ? "مدير" : "Manager"}</option>
                        </select>
                        <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                          ✓
                        </SubmitButton>
                      </form>
                      <form action={removeMemberAction}>
                        <input type="hidden" name="memberId" value={member.id} />
                        <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                          ✕
                        </SubmitButton>
                      </form>
                    </div>
                  ) : (
                    <span className="badge badge-brand">{member.role}</span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
