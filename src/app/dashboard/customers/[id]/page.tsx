import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { appointments, customers, services, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { statusLabel, translator } from "@/lib/i18n";
import { formatDateTime, formatMoney } from "@/lib/format";
import { Avatar, Card, EmptyState, PageHeader, SectionHeader, StatRow, StatusBadge } from "@/components/ui";
import { CustomerDialog } from "@/components/crud-forms";
import { SubmitButton } from "@/components/ui-client";
import { addLoyaltyPointsAction } from "@/actions/customers";

export const metadata = { title: "Customer" };

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireAuthContext("/dashboard/customers");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.businessId, ctx.business.id)))
    .limit(1);
  if (!customer) notFound();

  const history = await db
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      status: appointments.status,
      price: appointments.price,
      serviceName: services.name,
      serviceNameAr: services.nameAr,
      staffName: staff.name,
    })
    .from(appointments)
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .leftJoin(staff, eq(staff.id, appointments.staffId))
    .where(and(eq(appointments.businessId, ctx.business.id), eq(appointments.customerId, customer.id)))
    .orderBy(desc(appointments.startsAt))
    .limit(30);

  return (
    <div>
      <PageHeader
        title={customer.name}
        subtitle={customer.phone}
        actions={
          <>
            <Link href="/dashboard/customers" className="btn btn-ghost">
              {t("common.back")}
            </Link>
            <CustomerDialog
              locale={locale}
              customer={{
                id: customer.id,
                name: customer.name,
                phone: customer.phone,
                email: customer.email,
                notes: customer.notes,
              }}
            />
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="grid gap-4">
          <Card>
            <div className="mb-3 flex items-center gap-3">
              <Avatar name={customer.name} />
              <div className="min-w-0">
                <div className="truncate font-semibold">{customer.name}</div>
                <div className="text-xs muted" dir="ltr">
                  {customer.phone}
                </div>
              </div>
            </div>
            <StatRow label={t("customers.visits")} value={customer.visits} />
            <StatRow label={t("customers.spent")} value={formatMoney(customer.totalSpent, ctx.business.currency, locale)} />
            <StatRow label={t("customers.points")} value={<span className="badge badge-brand">{customer.loyaltyPoints}</span>} />
            <StatRow label={t("common.email")} value={customer.email ?? "—"} />
            {customer.notes ? (
              <div className="mt-3 rounded-lg bg-[var(--surface-2)] p-2 text-xs muted">{customer.notes}</div>
            ) : null}
          </Card>

          <Card>
            <SectionHeader title={t("customers.addPoints")} />
            <div className="flex gap-2">
              {[10, 25, 50].map((points) => (
                <form key={points} action={addLoyaltyPointsAction}>
                  <input type="hidden" name="id" value={customer.id} />
                  <input type="hidden" name="points" value={points} />
                  <SubmitButton className="btn btn-secondary btn-sm" pendingLabel="…">
                    +{points}
                  </SubmitButton>
                </form>
              ))}
              <form action={addLoyaltyPointsAction} className="flex gap-1">
                <input type="hidden" name="id" value={customer.id} />
                <input name="points" type="number" defaultValue={-10} className="input w-20 py-1 text-xs" />
                <SubmitButton className="btn btn-ghost btn-sm">±</SubmitButton>
              </form>
            </div>
          </Card>
        </div>

        <Card>
          <SectionHeader title={t("customers.history")} subtitle={`${history.length}`} />
          {history.length === 0 ? (
            <EmptyState title={t("common.noResults")} />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {history.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <div className="font-medium">
                      {locale === "ar" && row.serviceNameAr ? row.serviceNameAr : row.serviceName ?? t("common.service")}
                    </div>
                    <div className="text-xs muted">
                      {formatDateTime(row.startsAt, ctx.business.timezone, locale)}
                      {row.staffName ? ` · ${row.staffName}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={row.status} label={statusLabel(locale, row.status)} />
                    <span className="tabular-nums">{formatMoney(row.price, ctx.business.currency, locale)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
