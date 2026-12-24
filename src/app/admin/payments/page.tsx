import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses, payments, subscriptionPlans, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDateTime, formatMoney } from "@/lib/format";
import { Card, EmptyState, PageHeader, SectionHeader, StatusBadge } from "@/components/ui";
import { SubmitButton } from "@/components/ui-client";
import { approvePaymentAction, rejectPaymentAction } from "@/actions/admin";

export const metadata = { title: "Payments" };

export default async function AdminPaymentsPage() {
  await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const t = translator(locale);

  const rows = await db
    .select({
      id: payments.id,
      amount: payments.amount,
      currency: payments.currency,
      method: payments.method,
      reference: payments.reference,
      interval: payments.interval,
      status: payments.status,
      note: payments.note,
      createdAt: payments.createdAt,
      businessName: businesses.name,
      businessId: businesses.id,
      planName: subscriptionPlans.name,
      submittedBy: users.email,
    })
    .from(payments)
    .innerJoin(businesses, eq(businesses.id, payments.businessId))
    .innerJoin(subscriptionPlans, eq(subscriptionPlans.id, payments.planId))
    .leftJoin(users, eq(users.id, payments.submittedBy))
    .orderBy(desc(payments.createdAt))
    .limit(60);

  const pending = rows.filter((row) => row.status === "pending");
  const history = rows.filter((row) => row.status !== "pending");

  return (
    <div>
      <PageHeader title={t("admin.payments")} subtitle={t("billing.instructions")} />

      <Card>
        <SectionHeader title={t("admin.kpi.pending")} subtitle={`${pending.length}`} />
        {pending.length === 0 ? (
          <EmptyState title={t("admin.emptyPayments")} />
        ) : (
          <ul className="grid gap-2">
            {pending.map((row) => (
              <li key={row.id} className="rounded-lg border border-[var(--border)] p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">{row.businessName}</div>
                    <div className="text-xs muted">
                      {row.planName} · {row.interval} · {row.method} · <span dir="ltr">{row.reference}</span>
                    </div>
                    <div className="mt-1 text-xs muted">
                      {formatDateTime(row.createdAt, "Africa/Cairo", locale)}
                      {row.submittedBy ? ` · ${row.submittedBy}` : ""}
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="text-lg font-semibold tabular-nums">
                      {formatMoney(row.amount, row.currency, locale)}
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <form action={approvePaymentAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <SubmitButton className="btn btn-primary btn-sm" pendingLabel="…">
                      {t("admin.approve")}
                    </SubmitButton>
                  </form>
                  <form action={rejectPaymentAction} className="flex items-center gap-1">
                    <input type="hidden" name="id" value={row.id} />
                    <input name="note" placeholder={locale === "ar" ? "سبب الرفض" : "Rejection note"} className="input w-48 py-1 text-xs" />
                    <SubmitButton className="btn btn-secondary btn-sm" pendingLabel="…">
                      {t("admin.reject")}
                    </SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="mt-4">
        <SectionHeader title={t("billing.history")} />
        {history.length === 0 ? (
          <EmptyState title={t("common.noResults")} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("common.date")}</th>
                  <th>{locale === "ar" ? "النشاط" : "Business"}</th>
                  <th>{locale === "ar" ? "الباقة" : "Plan"}</th>
                  <th>{t("billing.reference")}</th>
                  <th className="text-end">{t("common.total")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap text-xs muted">{formatDateTime(row.createdAt, "Africa/Cairo", locale)}</td>
                    <td>{row.businessName}</td>
                    <td className="text-xs">{row.planName}</td>
                    <td className="text-xs" dir="ltr">
                      {row.reference}
                    </td>
                    <td className="text-end tabular-nums">{formatMoney(row.amount, row.currency, locale)}</td>
                    <td>
                      <StatusBadge status={row.status} />
                      {row.note ? <div className="mt-0.5 text-[10px] muted">{row.note}</div> : null}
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
