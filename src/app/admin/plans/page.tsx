import { asc, sql } from "drizzle-orm";
import { db } from "@/db";
import { subscriptionPlans, subscriptions } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatMoney } from "@/lib/format";
import { Card, PageHeader, SectionHeader } from "@/components/ui";
import { PlanDialog } from "@/components/crud-forms";

export const metadata = { title: "Plans" };

export default async function AdminPlansPage() {
  await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const t = translator(locale);

  const rows = await db
    .select({
      plan: subscriptionPlans,
      activeCount: sql<number>`(select count(*)::int from ${subscriptions} s where s.plan_id = ${subscriptionPlans.id} and s.status = 'active')`,
    })
    .from(subscriptionPlans)
    .orderBy(asc(subscriptionPlans.sort));

  return (
    <div>
      <PageHeader
        title={t("admin.plans")}
        subtitle={t("landing.pricing.subtitle")}
        actions={<PlanDialog locale={locale} />}
      />

      <div className="grid gap-3 lg:grid-cols-3">
        {rows.map(({ plan, activeCount }) => (
          <Card key={plan.id}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{plan.name}</h2>
                <p className="text-xs muted">{plan.nameAr ?? plan.code}</p>
              </div>
              <PlanDialog
                locale={locale}
                plan={{
                  id: plan.id,
                  code: plan.code,
                  name: plan.name,
                  nameAr: plan.nameAr,
                  description: plan.description,
                  priceMonthly: plan.priceMonthly,
                  priceYearly: plan.priceYearly,
                  currency: plan.currency,
                  maxBranches: plan.maxBranches,
                  maxStaff: plan.maxStaff,
                  features: plan.features,
                  isActive: plan.isActive,
                }}
              />
            </div>
            <div className="mt-3 text-2xl font-semibold tracking-tight tabular-nums">
              {formatMoney(plan.priceMonthly, plan.currency, locale)}
              <span className="text-xs font-normal muted">{t("landing.pricing.perMonth")}</span>
            </div>
            <p className="text-xs muted">
              {formatMoney(plan.priceYearly, plan.currency, locale)} · {plan.maxBranches} {t("nav.branches")} ·{" "}
              {plan.maxStaff} {t("catalog.staff")}
            </p>
            <div className="mt-3 flex flex-wrap gap-1">
              {plan.features.map((feature) => (
                <span key={feature} className="badge">
                  {feature}
                </span>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-2 text-xs muted">
              <span>{Number(activeCount)} active</span>
              <span className={`badge ${plan.isActive ? "badge-green" : ""}`}>
                {plan.isActive ? t("common.active") : t("common.inactive")}
              </span>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-4">
        <SectionHeader title={t("billing.instructions")} />
        <p className="text-xs leading-relaxed muted">{t("admin.impersonateHint")}</p>
      </Card>
    </div>
  );
}
