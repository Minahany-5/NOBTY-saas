import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { BranchDialog, DeleteButton, deleteBranchAction } from "@/components/crud-forms";

export const metadata = { title: "Branches" };

const DAY_KEYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function BranchesPage() {
  const ctx = await requireAuthContext("/dashboard/branches");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [rows, staffRows] = await Promise.all([
    db
      .select()
      .from(branches)
      .where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true)))
      .orderBy(asc(branches.name)),
    db
      .select({ id: staff.id, name: staff.name, branchId: staff.branchId })
      .from(staff)
      .where(and(eq(staff.businessId, ctx.business.id), eq(staff.isActive, true))),
  ]);

  const limit = ctx.plan?.maxBranches ?? 1;
  const readOnly = ctx.membership.role === "staff";
  const dayLabels =
    locale === "ar"
      ? { Sun: "الأحد", Mon: "الاثنين", Tue: "الثلاثاء", Wed: "الأربعاء", Thu: "الخميس", Fri: "الجمعة", Sat: "السبت" }
      : { Sun: "Sun", Mon: "Mon", Tue: "Tue", Wed: "Wed", Thu: "Thu", Fri: "Fri", Sat: "Sat" };

  return (
    <div>
      <PageHeader
        title={t("branches.title")}
        subtitle={`${t("branches.subtitle")} · ${rows.length}/${limit}`}
        actions={readOnly ? undefined : <BranchDialog locale={locale} />}
      />

      {rows.length === 0 ? (
        <Card>
          <EmptyState title={t("branches.empty")} />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {rows.map((branch) => (
            <Card key={branch.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">{branch.name}</h2>
                  <p className="text-xs muted">
                    {[branch.address, branch.city].filter(Boolean).join(", ") || t("common.address")}
                  </p>
                </div>
                {readOnly ? null : (
                  <div className="flex items-center gap-1">
                    <BranchDialog
                      locale={locale}
                      branch={{
                        id: branch.id,
                        name: branch.name,
                        address: branch.address,
                        city: branch.city,
                        phone: branch.phone,
                        openTime: branch.openTime,
                        closeTime: branch.closeTime,
                        workingDays: branch.workingDays,
                        timezone: branch.timezone,
                      }}
                    />
                    <DeleteButton action={deleteBranchAction} id={branch.id} confirmText={t("catalog.deleteConfirm")} />
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center gap-2 text-sm">
                <span className="badge badge-brand">
                  {branch.openTime} – {branch.closeTime}
                </span>
                <span className="text-xs muted">{branch.timezone}</span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1">
                {DAY_KEYS.map((day, index) => (
                  <span
                    key={day}
                    className={`badge ${branch.workingDays.includes(index) ? "badge-green" : ""}`}
                  >
                    {dayLabels[day as keyof typeof dayLabels]}
                  </span>
                ))}
              </div>

              <div className="mt-3 border-t border-[var(--border)] pt-2 text-xs muted">
                {staffRows.filter((member) => member.branchId === branch.id || !member.branchId).length}{" "}
                {t("catalog.staff")}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
