import Link from "next/link";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { QrCode, Monitor } from "lucide-react";
import { db } from "@/db";
import { customers, queueEntries, services, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card, PageHeader, SectionHeader } from "@/components/ui";
import { CopyField } from "@/components/ui-client";
import { QueueBoard, type QueueRow } from "@/components/queue-board";
import { link } from "@/lib/env";
import { upcomingBookings } from "@/lib/queue-estimate";
import { formatTime } from "@/lib/format";

export const metadata = { title: "Live queue" };

export default async function QueuePage() {
  const ctx = await requireAuthContext("/dashboard/queue");
  // eslint-disable-next-line react-hooks/purity -- server component, one render per request
  const closedSince = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const rows = await db
    .select({
      id: queueEntries.id,
      ticketNumber: queueEntries.ticketNumber,
      status: queueEntries.status,
      position: queueEntries.position,
      estimatedWaitMinutes: queueEntries.estimatedWaitMinutes,
      price: queueEntries.price,
      joinedAt: queueEntries.joinedAt,
      customerName: customers.name,
      customerPhone: customers.phone,
      serviceName: services.name,
      staffName: staff.name,
    })
    .from(queueEntries)
    .innerJoin(customers, eq(customers.id, queueEntries.customerId))
    .leftJoin(services, eq(services.id, queueEntries.serviceId))
    .leftJoin(staff, eq(staff.id, queueEntries.staffId))
    .where(
      and(
        eq(queueEntries.businessId, ctx.business.id),
        inArray(queueEntries.status, ["waiting", "called", "serving"]),
        ctx.membership.branchId ? eq(queueEntries.branchId, ctx.membership.branchId) : undefined,
      ),
    )
    .orderBy(asc(queueEntries.status), asc(queueEntries.joinedAt))
    .limit(100);

  // Closed tickets stay visible for a while: an accidental Complete, a customer
  // who stepped out, a no-show that turned out to be a late arrival. Everything
  // here is reversible inside the correction window, and every reversal is logged.
  const closedRows = await db
    .select({
      id: queueEntries.id,
      ticketNumber: queueEntries.ticketNumber,
      status: queueEntries.status,
      completedAt: queueEntries.completedAt,
      price: queueEntries.price,
      customerName: customers.name,
      serviceName: services.name,
      requeuedFromId: queueEntries.requeuedFromId,
    })
    .from(queueEntries)
    .innerJoin(customers, eq(customers.id, queueEntries.customerId))
    .leftJoin(services, eq(services.id, queueEntries.serviceId))
    .where(
      and(
        eq(queueEntries.businessId, ctx.business.id),
        inArray(queueEntries.status, ["done", "no_show", "cancelled"]),
        gte(queueEntries.completedAt, closedSince),
        ctx.membership.branchId ? eq(queueEntries.branchId, ctx.membership.branchId) : undefined,
      ),
    )
    .orderBy(desc(queueEntries.completedAt))
    .limit(12);

  const mapped: QueueRow[] = rows.map((row) => ({
    id: row.id,
    ticketNumber: row.ticketNumber,
    status: row.status,
    position: row.position,
    estimatedWaitMinutes: row.estimatedWaitMinutes,
    price: row.price === null ? null : Number(row.price),
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    serviceName: row.serviceName,
    staffName: row.staffName,
    joinedAt: row.joinedAt.toISOString(),
  }));

  // Booked customers hold a fixed slot: the front desk needs to see them next to
  // the line, otherwise "call next" can hand the chair to a walk-in right when a
  // booking is due.
  const dueSoon = await upcomingBookings(ctx.business.id, 120).catch(() => []);
  const joinPath = `/q/${ctx.business.slug}`;
  const displayPath = `/display/${ctx.business.slug}`;

  return (
    <div>
      <PageHeader
        title={t("queue.title")}
        subtitle={t("queue.subtitle")}
        actions={
          <Link href={displayPath} target="_blank" className="btn btn-secondary">
            <Monitor size={16} />
            {locale === "ar" ? "شاشة العرض" : "Display screen"}
          </Link>
        }
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-[1fr_300px]">
        <div>
          <QueueBoard
          rows={mapped}
          closed={closedRows.map((row) => ({
            id: row.id,
            ticketNumber: row.ticketNumber,
            status: row.status,
            completedAt: row.completedAt ? row.completedAt.toISOString() : null,
            price: row.price === null ? null : Number(row.price),
            customerName: row.customerName,
            serviceName: row.serviceName,
            requeued: Boolean(row.requeuedFromId),
          }))}
          locale={locale}
          branchId={ctx.membership.branchId ?? undefined}
        />

          <Card>
            <SectionHeader
              title={locale === "ar" ? "حجوزات قادمة (ساعتين)" : "Bookings due soon (2h)"}
              subtitle={
                locale === "ar"
                  ? "أصحاب الحجز لهم الأولوية — خد بالك قبل ما تنادي التالي"
                  : "Booked customers come first — check before calling the next ticket"
              }
            />
            {dueSoon.length === 0 ? (
              <p className="text-sm muted">
                {locale === "ar" ? "لا يوجد حجوزات في الساعتين القادمتين." : "No bookings in the next two hours."}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] text-sm">
                {dueSoon.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="font-semibold tabular-nums">
                      {formatTime(row.startsAt, ctx.business.timezone, locale)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {row.customerName}
                      {row.serviceName ? ` · ${row.serviceName}` : ""}
                    </span>
                    <span className="shrink-0 text-xs muted">{row.staffName ?? "—"}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card>
          <SectionHeader
            title={t("queue.qrTitle")}
            subtitle={t("queue.qrHint")}
            action={<QrCode size={16} className="muted" />}
          />
          <div className="qr-card mx-auto w-fit">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/qr?path=${encodeURIComponent(joinPath)}`} alt={t("queue.qrTitle")} width={200} height={200} />
          </div>
          <p className="mt-3 mb-1 text-xs font-medium muted">{t("queue.publicLink")}</p>
          <CopyField value={link(joinPath)} />
          <div className="mt-4 space-y-1 text-xs muted">
            <p>{locale === "ar" ? "١. اطبع الرمز وضعه عند الباب." : "1. Print the code and place it at the door."}</p>
            <p>{locale === "ar" ? "٢. يمسحه العميل ويأخذ رقمًا." : "2. Customers scan it and take a ticket."}</p>
            <p>{locale === "ar" ? "٣. نادِ التالي من هنا." : "3. Call the next person from here."}</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
