import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, count, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { businesses, customers, queueEntries } from "@/db/schema";
import { resolveLocale } from "@/lib/locale";
import { estimateWaitForTicket } from "@/lib/queue-estimate";
import { translator } from "@/lib/i18n";
import { Card } from "@/components/ui";
import { QueueTicket } from "@/components/public-flows";
import { LocaleSwitch } from "@/components/preferences";

export const metadata = { title: "Your place in the queue" };

export default async function TrackQueuePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [row] = await db
    .select({
      entry: queueEntries,
      business: businesses,
      customerName: customers.name,
    })
    .from(queueEntries)
    .innerJoin(businesses, eq(businesses.id, queueEntries.businessId))
    .innerJoin(customers, eq(customers.id, queueEntries.customerId))
    .where(eq(queueEntries.token, token))
    .limit(1);

  if (!row) notFound();

  const locale = await resolveLocale(row.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [waitingRow] = await db
    .select({ value: count() })
    .from(queueEntries)
    .where(and(eq(queueEntries.businessId, row.business.id), eq(queueEntries.status, "waiting")));

  const [aheadRow] = await db
    .select({ value: count() })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, row.business.id),
        eq(queueEntries.status, "waiting"),
        lte(queueEntries.joinedAt, row.entry.joinedAt),
      ),
    );

  const [serving] = await db
    .select({ ticketNumber: queueEntries.ticketNumber })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, row.business.id),
        inArray(queueEntries.status, ["called", "serving"]),
      ),
    )
    .orderBy(asc(queueEntries.calledAt))
    .limit(1);

  const position = Math.max(1, Number(aheadRow?.value ?? 1));
  // Booked customers hold their chair at a fixed time, so the live estimate has to
  // include the calendar — a walk-in whose turn falls inside a booking waits.
  const estimate =
    row.entry.status === "waiting"
      ? await estimateWaitForTicket(db, row.entry.businessId, {
          joinedAt: row.entry.joinedAt,
          staffId: row.entry.staffId,
          durationMinutes: row.entry.durationMinutes,
        }).catch(() => null)
      : null;

  return (
    <div className="mx-auto min-h-dvh max-w-md px-4 py-6">
      <header className="mb-4 flex items-center justify-between">
        <span className="text-sm font-semibold">{row.business.name}</span>
        <LocaleSwitch current={locale} />
      </header>

      <Card>
        <QueueTicket
          token={token}
          locale={locale}
          initial={{
            ticketNumber: row.entry.ticketNumber,
            status: row.entry.status,
            position,
            estimatedWaitMinutes: estimate ? estimate.waitMinutes : Number(aheadRow?.value ?? 1) * 12,
            businessName: row.business.name,
            servingNumber: serving?.ticketNumber ?? null,
            waiting: Number(waitingRow?.value ?? 0),
          }}
        />
      </Card>

      {estimate?.delayedByBooking ? (
        <p className="alert mt-3 text-xs">
          {locale === "ar"
            ? "في حجز مؤكد في نفس التوقيت — العميل اللي حجز له الأولوية، فدورك المتوقع بعد الموعد المحجوز."
            : "A customer has booked this slot — bookings are served first, so your turn is expected right after it."}
        </p>
      ) : null}

      <p className="mt-4 text-center text-xs muted">
        {t("common.customer")}: {row.customerName} ·{" "}
        <Link href={`/b/${row.business.slug}`} className="underline">
          {row.business.name}
        </Link>
      </p>
    </div>
  );
}
