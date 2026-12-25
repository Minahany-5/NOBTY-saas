import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  businesses,
  businessMembers,
  payments,
  subscriptionPlans,
  subscriptions,
  users,
} from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card, EmptyState, Kpi, PageHeader, SectionHeader, StatusBadge } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata = { title: "Platform admin" };

export default async function AdminHome() {
  await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const t = translator(locale);

  const [businessCount, activeSubs, pendingCount, mrrRow, recent, pending] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(businesses).where(eq(businesses.isActive, true)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(subscriptions)
      .where(eq(subscriptions.status, "active")),
    db
      .select({ count: sql<number>`count(*)::int`, amount: sql<string>`coalesce(sum(${payments.amount}),0)` })
      .from(payments)
      .where(eq(payments.status, "pending")),
    db
      .select({
        mrr: sql<string>`coalesce(sum(case when ${subscriptions.interval} = 'yearly' then ${subscriptionPlans.priceYearly} / 12 else ${subscriptionPlans.priceMonthly} end), 0)`,
      })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .where(eq(subscriptions.status, "active")),
    db
      .select({
        id: businesses.id,
        name: businesses.name,
        slug: businesses.slug,
        city: businesses.city,
        isActive: businesses.isActive,
        createdAt: businesses.createdAt,
        planName: subscriptionPlans.name,
        ownerEmail: users.email,
      })
      .from(businesses)
      .leftJoin(
        subscriptions,
        and(eq(subscriptions.businessId, businesses.id), eq(subscriptions.status, "active")),
      )
      .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
      .leftJoin(
        businessMembers,
        and(eq(businessMembers.businessId, businesses.id), eq(businessMembers.role, "owner")),
      )
      .leftJoin(users, eq(users.id, businessMembers.userId))
      .orderBy(desc(businesses.createdAt))
      .limit(8),
    db
      .select({
        id: payments.id,
        amount: payments.amount,
        currency: payments.currency,
        method: payments.method,
        reference: payments.reference,
        createdAt: payments.createdAt,
        businessName: businesses.name,
        planName: subscriptionPlans.name,
      })
      .from(payments)
      .innerJoin(businesses, eq(businesses.id, payments.businessId))
      .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, payments.planId))
      .where(eq(payments.status, "pending"))
      .orderBy(desc(payments.createdAt))
      .limit(6),
  ]);

  const currency = "EGP";

  return (
    <div>
      <PageHeader title={t("admin.title")} subtitle={t("admin.subtitle")} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label={t("admin.kpi.businesses")} value={String(Number(businessCount[0]?.count ?? 0))} />
        <Kpi label={t("admin.kpi.mrr")} value={formatMoney(Number(mrrRow[0]?.mrr ?? 0), currency, locale)} />
        <Kpi
          label={t("admin.kpi.pending")}
          value={String(Number(pendingCount[0]?.count ?? 0))}
          hint={formatMoney(Number(pendingCount[0]?.amount ?? 0), currency, locale)}
        />
        <Kpi label={t("admin.kpi.subscriptions")} value={String(Number(activeSubs[0]?.count ?? 0))} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader
            title={t("admin.payments")}
            action={
              <Link href="/admin/payments" className="btn btn-ghost btn-sm">
                {t("dashboard.viewAll")}
              </Link>
            }
          />
          {pending.length === 0 ? (
            <EmptyState title={t("admin.emptyPayments")} />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {pending.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{row.businessName}</div>
                    <div className="text-xs muted">
                      {row.planName} · {row.method} · <span dir="ltr">{row.reference}</span>
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="tabular-nums">{formatMoney(row.amount, row.currency, locale)}</div>
                    <div className="text-[10px] muted">{formatDate(row.createdAt, "Africa/Cairo", locale)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <SectionHeader
            title={t("admin.businesses")}
            action={
              <Link href="/admin/businesses" className="btn btn-ghost btn-sm">
                {t("dashboard.viewAll")}
              </Link>
            }
          />
          <ul className="divide-y divide-[var(--border)]">
            {recent.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium">{row.name}</div>
                  <div className="truncate text-xs muted">
                    /{row.slug}
                    {row.ownerEmail ? ` · ${row.ownerEmail}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <span className="badge">{row.planName ?? "free"}</span>
                  <StatusBadge status={row.isActive ? "active" : "cancelled"} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <p className="mt-4 text-xs muted">{t("admin.impersonateHint")}</p>
    </div>
  );
}
