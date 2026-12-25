import Link from "next/link";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import {
  appointments,
  branches,
  customers,
  services,
  staff,
  staffServices,
} from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { statusLabel, translator } from "@/lib/i18n";
import { addDaysKey, dateKey, endOfDayUtc, isValidDateKey, startOfDayUtc } from "@/lib/time";
import { formatMoney, formatTime } from "@/lib/format";
import { Card, EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import { AppointmentDialog } from "@/components/appointment-dialog";
import { SubmitButton } from "@/components/ui-client";
import {
  cancelAppointmentAction,
  completeAppointmentAction,
  markNoShowAction,
} from "@/actions/booking";

export const metadata = { title: "Appointments" };

export default async function AppointmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; status?: string; new?: string }>;
}) {
  const ctx = await requireAuthContext("/dashboard/appointments");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const tz = ctx.business.timezone;
  const params = await searchParams;
  const today = dateKey(new Date(), tz);
  const date = isValidDateKey(params.date) ? params.date : today;
  const openNewAppointment = params.new === "appointment";
  const statusFilter = ["pending", "confirmed", "completed", "cancelled", "no_show"].includes(params.status ?? "")
    ? params.status
    : undefined;

  const [rows, serviceRows, staffRows, branchRows, customerRows] = await Promise.all([
    db
      .select({
        id: appointments.id,
        startsAt: appointments.startsAt,
        endsAt: appointments.endsAt,
        status: appointments.status,
        price: appointments.price,
        source: appointments.source,
        customerName: customers.name,
        customerPhone: customers.phone,
        serviceName: services.name,
        serviceNameAr: services.nameAr,
        staffName: staff.name,
        staffColor: staff.color,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(staff, eq(staff.id, appointments.staffId))
      .where(
        and(
          eq(appointments.businessId, ctx.business.id),
          gte(appointments.startsAt, startOfDayUtc(date, tz)),
          lt(appointments.startsAt, endOfDayUtc(date, tz)),
          statusFilter ? eq(appointments.status, statusFilter) : undefined,
          ctx.membership.staffId ? eq(appointments.staffId, ctx.membership.staffId) : undefined,
          ctx.membership.branchId ? eq(appointments.branchId, ctx.membership.branchId) : undefined,
        ),
      )
      .orderBy(asc(appointments.startsAt)),
    db
      .select({ id: services.id, name: services.name, nameAr: services.nameAr, price: services.price, durationMinutes: services.durationMinutes })
      .from(services)
      .where(and(eq(services.businessId, ctx.business.id), eq(services.isActive, true))),
    db
      .select({ id: staff.id, name: staff.name, color: staff.color })
      .from(staff)
      .where(and(eq(staff.businessId, ctx.business.id), eq(staff.isActive, true))),
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true))),
    db
      .select({ id: customers.id, name: customers.name, phone: customers.phone })
      .from(customers)
      .where(eq(customers.businessId, ctx.business.id))
      .orderBy(asc(customers.name))
      .limit(200),
  ]);

  const assignments = await db
    .select({ staffId: staffServices.staffId, serviceId: staffServices.serviceId })
    .from(staffServices)
    .innerJoin(staff, eq(staff.id, staffServices.staffId))
    .where(eq(staff.businessId, ctx.business.id));

  const staffOptions = staffRows.map((member) => ({
    ...member,
    serviceIds: assignments.filter((row) => row.staffId === member.id).map((row) => row.serviceId),
  }));

  const statuses = ["pending", "confirmed", "completed", "cancelled", "no_show"] as const;
  const total = rows
    .filter((row) => row.status !== "cancelled" && row.status !== "no_show")
    .reduce((sum, row) => sum + Number(row.price), 0);

  return (
    <div>
      <PageHeader
        title={t("appointments.title")}
        subtitle={t("appointments.subtitle")}
        actions={
          <AppointmentDialog
            locale={locale}
            currency={ctx.business.currency}
            services={serviceRows}
            staff={staffOptions}
            branches={branchRows}
            customers={customerRows}
            defaultBranchId={branchRows[0]?.id}
            today={today}
            defaultOpen={openNewAppointment}
          />
        }
      />

      {serviceRows.length === 0 ? (
        <div className="alert mb-4 grid gap-2">
          <p className="text-sm font-semibold">{t("booking.noServicesTitle")}</p>
          <p className="text-xs">{t("booking.noServicesHint")}</p>
          <Link href="/dashboard/catalog?new=service" className="btn btn-primary btn-sm justify-self-start">
            {t("catalog.newService")}
          </Link>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link href={`/dashboard/appointments?date=${addDaysKey(date, -1)}`} className="btn btn-secondary btn-sm">
            ‹
          </Link>
          <form className="flex items-center gap-2" action="/dashboard/appointments">
            <input type="date" name="date" defaultValue={date} className="input w-auto py-1.5 text-sm" />
            <button className="btn btn-secondary btn-sm" type="submit">
              {locale === "ar" ? "انتقال" : "Go"}
            </button>
          </form>
          <Link href={`/dashboard/appointments?date=${addDaysKey(date, 1)}`} className="btn btn-secondary btn-sm">
            ›
          </Link>
          <Link href={`/dashboard/appointments?date=${today}`} className="btn btn-ghost btn-sm">
            {t("common.today")}
          </Link>
        </div>
        <div className="text-sm">
          <span className="muted">{t("common.total")}: </span>
          <span className="font-semibold tabular-nums">{formatMoney(total, ctx.business.currency, locale)}</span>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-1">
        <Link
          href={`/dashboard/appointments?date=${date}`}
          className="pill-tab"
          data-active={!statusFilter}
          style={{ border: "1px solid var(--border)" }}
        >
          {t("common.all")}
        </Link>
        {statuses.map((status) => (
          <Link
            key={status}
            href={`/dashboard/appointments?date=${date}&status=${status}`}
            className="pill-tab"
            data-active={statusFilter === status}
            style={{ border: "1px solid var(--border)" }}
          >
            {t(`appointments.status.${status}`)}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState title={t("dashboard.emptyAppointments")} hint={t("appointments.subtitle")} />
        </Card>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t("common.time")}</th>
                <th>{t("common.customer")}</th>
                <th>{t("common.service")}</th>
                <th>{t("common.staff")}</th>
                <th>{t("common.status")}</th>
                <th className="text-end">{t("common.price")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap font-medium tabular-nums">
                    {formatTime(row.startsAt, tz, locale)}
                    <span className="muted"> – {formatTime(row.endsAt, tz, locale)}</span>
                  </td>
                  <td>
                    <div className="font-medium">{row.customerName}</div>
                    <div className="text-xs muted" dir="ltr">
                      {row.customerPhone}
                    </div>
                  </td>
                  <td>{locale === "ar" && row.serviceNameAr ? row.serviceNameAr : row.serviceName ?? "—"}</td>
                  <td>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-2 rounded-full" style={{ background: row.staffColor ?? "var(--muted)" }} />
                      {row.staffName ?? "—"}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={row.status} label={statusLabel(locale, row.status)} />
                  </td>
                  <td className="text-end tabular-nums">{formatMoney(row.price, ctx.business.currency, locale)}</td>
                  <td>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {row.status === "confirmed" || row.status === "pending" ? (
                        <>
                          <form action={completeAppointmentAction}>
                            <input type="hidden" name="id" value={row.id} />
                            <SubmitButton className="btn btn-secondary btn-sm" pendingLabel="…">
                              {t("appointments.markCompleted")}
                            </SubmitButton>
                          </form>
                          <form action={markNoShowAction}>
                            <input type="hidden" name="id" value={row.id} />
                            <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                              {t("appointments.markNoShow")}
                            </SubmitButton>
                          </form>
                          <form action={cancelAppointmentAction}>
                            <input type="hidden" name="id" value={row.id} />
                            <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                              {t("common.cancel")}
                            </SubmitButton>
                          </form>
                        </>
                      ) : null}
                    </div>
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
