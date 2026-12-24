import Link from "next/link";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { customers } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDate, formatMoney } from "@/lib/format";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { CustomerDialog } from "@/components/crud-forms";

export const metadata = { title: "Customers" };

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const ctx = await requireAuthContext("/dashboard/customers");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 80);

  const where = q
    ? and(
        eq(customers.businessId, ctx.business.id),
        or(ilike(customers.name, `%${q}%`), ilike(customers.phone, `%${q}%`)),
      )
    : eq(customers.businessId, ctx.business.id);

  const rows = await db
    .select()
    .from(customers)
    .where(where)
    .orderBy(desc(customers.lastVisitAt), asc(customers.name))
    .limit(100);

  const [totals] = await db
    .select({
      count: sql<number>`count(*)::int`,
      spent: sql<string>`coalesce(sum(${customers.totalSpent}), 0)`,
    })
    .from(customers)
    .where(eq(customers.businessId, ctx.business.id));

  return (
    <div>
      <PageHeader
        title={t("customers.title")}
        subtitle={t("customers.subtitle")}
        actions={<CustomerDialog locale={locale} />}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="kpi">
          <span className="kpi-label">{t("customers.title")}</span>
          <span className="kpi-value">{Number(totals?.count ?? 0)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{t("customers.spent")}</span>
          <span className="kpi-value">{formatMoney(totals?.spent ?? 0, ctx.business.currency, locale)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{t("customers.visits")}</span>
          <span className="kpi-value">{rows.reduce((sum, row) => sum + row.visits, 0)}</span>
        </div>
      </div>

      <form className="mb-3 flex gap-2" action="/dashboard/customers">
        <input
          name="q"
          defaultValue={q}
          className="input max-w-sm"
          placeholder={t("customers.searchPlaceholder")}
          type="search"
        />
        <button className="btn btn-secondary" type="submit">
          {t("common.search")}
        </button>
      </form>

      {rows.length === 0 ? (
        <Card>
          <EmptyState title={t("customers.none")} />
        </Card>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t("common.name")}</th>
                <th>{t("common.phone")}</th>
                <th>{t("customers.visits")}</th>
                <th>{t("customers.spent")}</th>
                <th>{t("customers.points")}</th>
                <th>{t("customers.lastVisit")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link href={`/dashboard/customers/${row.id}`} className="font-medium hover:underline">
                      {row.name}
                    </Link>
                    {row.email ? <div className="text-xs muted">{row.email}</div> : null}
                  </td>
                  <td dir="ltr" className="text-xs">
                    {row.phone}
                  </td>
                  <td className="tabular-nums">{row.visits}</td>
                  <td className="tabular-nums">{formatMoney(row.totalSpent, ctx.business.currency, locale)}</td>
                  <td>
                    <span className="badge badge-brand">{row.loyaltyPoints}</span>
                  </td>
                  <td className="text-xs muted">
                    {row.lastVisitAt ? formatDate(row.lastVisitAt, ctx.business.timezone, locale) : "—"}
                  </td>
                  <td className="text-end">
                    <Link href={`/dashboard/customers/${row.id}`} className="btn btn-ghost btn-sm">
                      {t("common.view")}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
