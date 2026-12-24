import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { CalendarDays, Clock, MapPin, Scissors, User } from "lucide-react";
import { db } from "@/db";
import { appointments, businesses, customers, services, staff } from "@/db/schema";
import { resolveLocale } from "@/lib/locale";
import { statusLabel, translator } from "@/lib/i18n";
import { formatDateTime, formatMoney } from "@/lib/format";
import { dateKey } from "@/lib/time";
import { Card, StatusBadge } from "@/components/ui";
import { ManageBooking } from "@/components/public-flows";

export const metadata = { title: "Manage your booking" };

export default async function ManageBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [row] = await db
    .select({
      appointment: appointments,
      business: businesses,
      customer: customers,
      service: services,
      staffName: staff.name,
    })
    .from(appointments)
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .leftJoin(staff, eq(staff.id, appointments.staffId))
    .where(eq(appointments.manageToken, token))
    .limit(1);

  if (!row) notFound();

  const locale = await resolveLocale(row.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const appointment = row.appointment;
  const windowMs = row.business.cancellationWindowMinutes * 60_000;
  // eslint-disable-next-line react-hooks/purity -- this server component renders once per request; "now" is the request time by definition.
  const now = Date.now();
  const withinWindow = appointment.startsAt.getTime() - windowMs > now;
  const modifiable =
    withinWindow && ["pending", "confirmed"].includes(appointment.status) && row.business.isActive;

  return (
    <div className="mx-auto min-h-dvh max-w-2xl px-4 py-8">
      <div className="mb-5 flex items-center justify-between">
        <Link href={`/b/${row.business.slug}`} className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-8 place-items-center rounded-lg text-white" style={{ background: row.business.brandColor }}>
            <Scissors size={15} />
          </span>
          {row.business.name}
        </Link>
        <StatusBadge status={appointment.status} label={statusLabel(locale, appointment.status)} />
      </div>

      <Card>
        <h1 className="text-lg font-semibold tracking-tight">{t("booking.manage")}</h1>
        <p className="mt-0.5 text-sm muted">
          {locale === "ar" ? "يمكنك تغيير الموعد أو إلغاؤه ضمن المدة المسموحة." : "Change or cancel within the allowed window."}
        </p>

        <dl className="mt-4 grid gap-2.5 text-sm">
          <div className="flex items-center gap-2">
            <CalendarDays size={15} className="muted" />
            {formatDateTime(appointment.startsAt, row.business.timezone, locale)}
          </div>
          <div className="flex items-center gap-2">
            <Clock size={15} className="muted" />
            {row.service
              ? locale === "ar" && row.service.nameAr
                ? row.service.nameAr
                : row.service.name
              : t("common.service")}
            {row.service ? (
              <span className="muted">
                ({row.service.durationMinutes} {t("common.minutes")})
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <User size={15} className="muted" />
            {row.staffName ?? t("booking.anyStaff")}
          </div>
          <div className="flex items-center gap-2">
            <MapPin size={15} className="muted" />
            {[row.business.address, row.business.city].filter(Boolean).join(", ") || row.business.name}
          </div>
          <div className="flex items-center justify-between border-t border-[var(--border)] pt-2">
            <span className="muted">{t("common.total")}</span>
            <span className="font-semibold tabular-nums">
              {formatMoney(appointment.price, row.business.currency, locale)}
            </span>
          </div>
        </dl>

        <div className="mt-5 border-t border-[var(--border)] pt-4">
          <ManageBooking
            token={token}
            slug={row.business.slug}
            locale={locale}
            serviceId={appointment.serviceId}
            staffId={appointment.staffId}
            branchId={appointment.branchId}
            canModify={modifiable}
            today={dateKey(new Date(), row.business.timezone)}
          />
        </div>
      </Card>

      <p className="mt-4 text-center text-xs muted">
        {locale === "ar" ? "للاستفسار:" : "Questions?"}{" "}
        {row.business.phone ? <a href={`tel:${row.business.phone}`} className="underline">{row.business.phone}</a> : row.business.name}
      </p>
    </div>
  );
}
