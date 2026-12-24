import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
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

export const metadata = { title: "Live queue" };

export default async function QueuePage() {
  const ctx = await requireAuthContext("/dashboard/queue");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const rows = await db
    .select({
      id: queueEntries.id,
      ticketNumber: queueEntries.ticketNumber,
      status: queueEntries.status,
      position: queueEntries.position,
      estimatedWaitMinutes: queueEntries.estimatedWaitMinutes,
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

  const mapped: QueueRow[] = rows.map((row) => ({
    id: row.id,
    ticketNumber: row.ticketNumber,
    status: row.status,
    position: row.position,
    estimatedWaitMinutes: row.estimatedWaitMinutes,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    serviceName: row.serviceName,
    staffName: row.staffName,
    joinedAt: row.joinedAt.toISOString(),
  }));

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
        <QueueBoard rows={mapped} locale={locale} branchId={ctx.membership.branchId ?? undefined} />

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
