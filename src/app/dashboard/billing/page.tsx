import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { branches, payments, platformSettings, staff, subscriptionPlans, subscriptions } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDate, formatMoney } from "@/lib/format";
import { Card, EmptyState, PageHeader, SectionHeader, StatusBadge, StatRow } from "@/components/ui";
import { PaymentForm } from "@/components/crud-forms";
import { SubmitButton } from "@/components/ui-client";
import { selectFreePlanAction } from "@/actions/billing";

export const metadata = { title: "Billing" };

export default async function BillingPage() {
  const ctx = await requireAuthContext("/dashboard/billing");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [plans, history, instructionRow, branchCount, staffCount, subscriptionRow] = await Promise.all([
    db.select().from(subscriptionPlans).where(eq(subscriptionPlans.isActive, true)).orderBy(subscriptionPlans.sort),
    db
      .select({ id: payments.id, amount: payments.amount, method: payments.method, reference: payments.reference, status: payments.status, createdAt: payments.createdAt, interval: payments.interval })
      .from(payments)
      .where(eq(payments.businessId, ctx.business.id))
      .orderBy(desc(payments.createdAt))
      .limit(20),
    db.select().from(platformSettings).where(eq(platformSettings.key, "payment_instructions")).limit(1),
    db.select({ count: sql<number>`count(*)::int` }).from(branches).where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true))),
    db.select({ count: sql<number>`count(*)::int` }).from(staff).where(and(eq(staff.businessId, ctx.business.id), eq(staff.isActive, true))),
    db
      .select({ interval: subscriptions.interval, currentPeriodEnd: subscriptions.currentPeriodEnd })
      .from(subscriptions)
      .where(and(eq(subscriptions.businessId, ctx.business.id), eq(subscriptions.status, "active")))
      .limit(1),
  ]);

  const instructions = (instructionRow[0]?.value as { text?: string } | undefined)?.text ?? "";
  const paidPlans = plans.filter((plan) => Number(plan.priceMonthly) > 0).map((plan) => ({
    id: plan.id,
    name: plan.name,
    priceMonthly: plan.priceMonthly,
    priceYearly: plan.priceYearly,
  }));

  return (
    <div>
      <PageHeader title={t("billing.title")} subtitle={t("billing.subtitle")} />

      <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
        <Card>
          <SectionHeader
            title={t("billing.currentPlan")}
            action={ctx.plan ? <span className="badge badge-brand">{ctx.plan.name}</span> : null}
          />
          <StatRow label={t("billing.interval.monthly")} value={t(`billing.interval.${subscriptionRow[0]?.interval === "yearly" ? "yearly" : "monthly"}`)} />
          {subscriptionRow[0]?.currentPeriodEnd ? (
            <StatRow label={t("billing.expires", { date: "" })} value={formatDate(subscriptionRow[0].currentPeriodEnd, ctx.business.timezone, locale)} />
          ) : null}
          <StatRow label={t("nav.branches")} value={`${Number(branchCount[0]?.count ?? 0)} / ${ctx.plan?.maxBranches ?? 1}`} />
          <StatRow label={t("catalog.staff")} value={`${Number(staffCount[0]?.count ?? 0)} / ${ctx.plan?.maxStaff ?? 3}`} />
          {ctx.plan?.features?.length ? (
            <ul className="mt-3 grid gap-1 text-xs muted">
              {ctx.plan.features.map((feature) => (
                <li key={feature}>• {feature}</li>
              ))}
            </ul>
          ) : null}
          {ctx.plan && ctx.plan.code !== "free" ? (
            <form action={selectFreePlanAction} className="mt-4">
              <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                {t("billing.downgrade")} — Free
              </SubmitButton>
            </form>
          ) : null}
        </Card>

        <Card>
          <SectionHeader title={t("billing.payManual")} />
          <p className="mb-3 whitespace-pre-wrap rounded-lg bg-[var(--surface-2)] p-3 text-xs leading-relaxed muted">
            {instructions || t("billing.instructions")}
          </p>
          {paidPlans.length > 0 ? (
            <PaymentForm locale={locale} plans={paidPlans} currency={ctx.business.currency} />
          ) : (
            <p className="text-sm muted">{t("common.noResults")}</p>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <SectionHeader title={t("billing.history")} />
        {history.length === 0 ? (
          <EmptyState title={t("billing.noPayments")} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("common.date")}</th>
                  <th>{t("billing.method")}</th>
                  <th>{t("billing.reference")}</th>
                  <th>{t("billing.interval.monthly")}</th>
                  <th className="text-end">{t("common.total")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td className="text-xs muted">{formatDate(row.createdAt, ctx.business.timezone, locale)}</td>
                    <td>{t(`billing.method.${row.method}` as "billing.method.bank")}</td>
                    <td dir="ltr" className="text-xs">
                      {row.reference}
                    </td>
                    <td>{t(`billing.interval.${row.interval as "monthly" | "yearly"}`)}</td>
                    <td className="text-end tabular-nums">{formatMoney(row.amount, ctx.business.currency, locale)}</td>
                    <td>
                      <StatusBadge status={row.status} label={t(`billing.${row.status}` as "billing.pending")} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
