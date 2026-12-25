import Link from "next/link";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { ArrowRight, CalendarCheck, Clock, Users, Wallet } from "lucide-react";
import { db } from "@/db";
import {
  appointments,
  branches,
  customers,
  queueEntries,
  services,
  staff,
  staffServices,
} from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { statusLabel, translator } from "@/lib/i18n";
import { monthStats } from "@/lib/metrics";
import { dateKey, endOfDayUtc, startOfDayUtc } from "@/lib/time";
import { formatMoney, formatTime } from "@/lib/format";
import { Card, EmptyState, Kpi, PageHeader, SectionHeader, StatusBadge } from "@/components/ui";
import { AppointmentDialog } from "@/components/appointment-dialog";

export const metadata = { title: "Overview" };

export default async function DashboardOverview() {
  const ctx = await requireAuthContext("/dashboard");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const tz = ctx.business.timezone;
  const today = dateKey(new Date(), tz);

  const [stats, todayRows, queueRows, serviceRows, staffRows, branchRows, customerRows] = await Promise.all([
    monthStats(ctx.business),
    db
      .select({
        id: appointments.id,
        startsAt: appointments.startsAt,
        status: appointments.status,
        price: appointments.price,
        customerName: customers.name,
        serviceName: services.name,
        serviceNameAr: services.nameAr,
        staffName: staff.name,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(staff, eq(staff.id, appointments.staffId))
      .where(
        and(
          eq(appointments.businessId, ctx.business.id),
          gte(appointments.startsAt, startOfDayUtc(today, tz)),
          lt(appointments.startsAt, endOfDayUtc(today, tz)),
          ctx.membership.staffId ? eq(appointments.staffId, ctx.membership.staffId) : undefined,
        ),
      )
      .orderBy(asc(appointments.startsAt))
      .limit(24),
    db
      .select({
        id: queueEntries.id,
        ticketNumber: queueEntries.ticketNumber,
        status: queueEntries.status,
        customerName: customers.name,
        estimatedWaitMinutes: queueEntries.estimatedWaitMinutes,
      })
      .from(queueEntries)
      .innerJoin(customers, eq(customers.id, queueEntries.customerId))
      .where(
        and(
          eq(queueEntries.businessId, ctx.business.id),
          inArray(queueEntries.status, ["waiting", "called", "serving"]),
        ),
      )
      .orderBy(asc(queueEntries.status), asc(queueEntries.position))
      .limit(6),
    db
      .select({ id: services.id, name: services.name, nameAr: services.nameAr, price: services.price, durationMinutes: services.durationMinutes })
      .from(services)
      .where(and(eq(services.businessId, ctx.business.id), eq(services.isActive, true)))
      .orderBy(asc(services.name)),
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

  const money = (value: number | string) => formatMoney(value, ctx.business.currency, locale);

  return (
    <div>
      <PageHeader
        title={t("dashboard.welcome", { name: ctx.user.name.split(" ")[0] })}
        subtitle={`${ctx.business.name} · ${today}`}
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
          />
        }
      />

      {!ctx.plan || ctx.plan.code === "free" ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
          <span>
            {ctx.plan ? t("dashboard.planBanner", { plan: ctx.plan.name }) : t("dashboard.planFree")}
            {ctx.plan?.code === "free" ? ` — ${t("dashboard.planFree")}` : ""}
          </span>
          <Link href="/dashboard/billing" className="btn btn-secondary btn-sm">
            {t("dashboard.upgrade")}
            <ArrowRight size={13} />
          </Link>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label={t("dashboard.kpi.today")} value={String(stats.todayBookings)} icon={<CalendarCheck size={17} />} />
        <Kpi
          label={t("dashboard.kpi.revenue")}
          value={money(stats.revenueMonth)}
          hint={
            stats.walkIns > 0
              ? `${stats.walkIns} ${locale === "ar" ? "بدون حجز" : "walk-ins"} · ${money(stats.walkInRevenue)}`
              : undefined
          }
          icon={<Wallet size={17} />}
        />
        <Kpi label={t("dashboard.kpi.waiting")} value={String(stats.waitingNow)} icon={<Clock size={17} />} />
        <Kpi
          label={t("dashboard.kpi.customers")}
          value={String(stats.totalCustomers)}
          hint={`${stats.newCustomers} ${locale === "ar" ? "جديد هذا الشهر" : "new this month"}`}
          icon={<Users size={17} />}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <Card>
          <SectionHeader
            title={t("common.todaySchedule")}
            subtitle={formatMoney(stats.revenueMonth, ctx.business.currency, locale)}
            action={
              <Link href="/dashboard/appointments" className="btn btn-ghost btn-sm">
                {t("dashboard.viewAll")}
              </Link>
            }
          />
          {todayRows.length === 0 ? (
            <EmptyState title={t("dashboard.emptyAppointments")} />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {todayRows.slice(0, 8).map((row) => (
                <li key={row.id} className="flex items-center gap-3 py-2.5">
                  <div className="w-14 shrink-0 text-xs font-semibold tabular-nums">
                    {formatTime(row.startsAt, tz, locale)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{row.customerName}</div>
                    <div className="truncate text-xs muted">
                      {locale === "ar" && row.serviceNameAr ? row.serviceNameAr : row.serviceName ?? t("common.service")}
                      {row.staffName ? ` · ${row.staffName}` : ""}
                    </div>
                  </div>
                  <div className="text-end">
                    <StatusBadge status={row.status} label={statusLabel(locale, row.status)} />
                    <div className="mt-1 text-xs tabular-nums muted">{money(row.price)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="grid gap-4">
          <Card>
            <SectionHeader
              title={t("dashboard.queueSnapshot")}
              action={
                <Link href="/dashboard/queue" className="btn btn-ghost btn-sm">
                  {t("dashboard.openQueue")}
                </Link>
              }
            />
            {queueRows.length === 0 ? (
              <EmptyState title={t("queue.empty")} />
            ) : (
              <ul className="grid gap-2">
                {queueRows.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums"
                        style={{ background: "var(--brand)", color: "var(--brand-fg)" }}
                      >
                        #{row.ticketNumber}
                      </span>
                      <span className="text-sm">{row.customerName}</span>
                    </div>
                    <StatusBadge status={row.status} label={String(row.estimatedWaitMinutes) + " " + t("common.minutes")} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <SectionHeader title={t("dashboard.quickActions")} />
            <div className="grid gap-2">
              <Link href="/dashboard/appointments" className="btn btn-secondary justify-start">
                {t("dashboard.newAppointment")}
              </Link>
              <Link href="/dashboard/customers" className="btn btn-secondary justify-start">
                {t("dashboard.addCustomer")}
              </Link>
              <Link href="/dashboard/catalog" className="btn btn-secondary justify-start">
                {t("dashboard.addService")}
              </Link>
              <Link href="/dashboard/queue" className="btn btn-secondary justify-start">
                {t("dashboard.openQueue")}
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
