import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, businesses, businessMembers, staff, subscriptionPlans, subscriptions, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDate } from "@/lib/format";
import { PageHeader, StatusBadge } from "@/components/ui";
import { SubmitButton } from "@/components/ui-client";
import { toggleBusinessAction } from "@/actions/admin";

export const metadata = { title: "Businesses" };

export default async function AdminBusinessesPage() {
  await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const t = translator(locale);

  const rows = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      slug: businesses.slug,
      city: businesses.city,
      isActive: businesses.isActive,
      createdAt: businesses.createdAt,
      planName: subscriptionPlans.name,
      status: subscriptions.status,
      ownerEmail: users.email,
      branchCount: sql<number>`(select count(*)::int from ${branches} b where b.business_id = ${businesses.id} and b.is_active = true)`,
      staffCount: sql<number>`(select count(*)::int from ${staff} s where s.business_id = ${businesses.id} and s.is_active = true)`,
    })
    .from(businesses)
    .leftJoin(subscriptions, and(eq(subscriptions.businessId, businesses.id), eq(subscriptions.status, "active")))
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .leftJoin(businessMembers, and(eq(businessMembers.businessId, businesses.id), eq(businessMembers.role, "owner")))
    .leftJoin(users, eq(users.id, businessMembers.userId))
    .orderBy(desc(businesses.createdAt))
    .limit(100);

  return (
    <div>
      <PageHeader title={t("admin.businesses")} subtitle={`${rows.length}`} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t("common.name")}</th>
              <th>{locale === "ar" ? "المالك" : "Owner"}</th>
              <th>{locale === "ar" ? "الباقة" : "Plan"}</th>
              <th>{t("nav.branches")}</th>
              <th>{t("catalog.staff")}</th>
              <th>{locale === "ar" ? "أُنشئ" : "Created"}</th>
              <th>{t("common.status")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <div className="font-medium">{row.name}</div>
                  <a href={`/b/${row.slug}`} target="_blank" rel="noreferrer" className="text-xs muted hover:underline">
                    /b/{row.slug}
                  </a>
                </td>
                <td className="text-xs" dir="ltr">
                  {row.ownerEmail ?? "—"}
                </td>
                <td>
                  <span className="badge badge-brand">{row.planName ?? "free"}</span>
                </td>
                <td className="tabular-nums">{Number(row.branchCount)}</td>
                <td className="tabular-nums">{Number(row.staffCount)}</td>
                <td className="text-xs muted">{formatDate(row.createdAt, "Africa/Cairo", locale)}</td>
                <td>
                  <StatusBadge status={row.isActive ? "active" : "cancelled"} />
                </td>
                <td className="text-end">
                  <form action={toggleBusinessAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="active" value={(!row.isActive).toString()} />
                    <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                      {row.isActive ? t("admin.suspend") : t("admin.activate")}
                    </SubmitButton>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
