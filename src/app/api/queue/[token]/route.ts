import { NextResponse } from "next/server";
import { estimateWaitForTicket } from "@/lib/queue-estimate";
import { and, asc, count, eq, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { businesses, queueEntries } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * The ticket page polls this endpoint; every poll used to be a function
 * invocation. A five second shared cache keeps the number fresh enough for a
 * queue estimate while turning most polls into CDN hits, which is what makes a
 * free-tier project survive a busy Saturday.
 */
const CACHE_HEADERS = { "Cache-Control": "public, s-maxage=5, stale-while-revalidate=25" };

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!token || token.length < 8) {
    return NextResponse.json({ error: "invalid" }, { status: 400, headers: CACHE_HEADERS });
  }

  const [row] = await db
    .select({
      entry: queueEntries,
      businessName: businesses.name,
    })
    .from(queueEntries)
    .innerJoin(businesses, eq(businesses.id, queueEntries.businessId))
    .where(eq(queueEntries.token, token))
    .limit(1);

  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404, headers: CACHE_HEADERS });

  const [ahead] = await db
    .select({ value: count() })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, row.entry.businessId),
        eq(queueEntries.status, "waiting"),
        lte(queueEntries.joinedAt, row.entry.joinedAt),
      ),
    );

  const [waiting] = await db
    .select({ value: count() })
    .from(queueEntries)
    .where(and(eq(queueEntries.businessId, row.entry.businessId), eq(queueEntries.status, "waiting")));

  const [serving] = await db
    .select({ ticketNumber: queueEntries.ticketNumber })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, row.entry.businessId),
        inArray(queueEntries.status, ["called", "serving"]),
      ),
    )
    .orderBy(asc(queueEntries.calledAt))
    .limit(1);

  const estimate =
    row.entry.status === "waiting"
      ? await estimateWaitForTicket(db, row.entry.businessId, {
          joinedAt: row.entry.joinedAt,
          staffId: row.entry.staffId,
          durationMinutes: row.entry.durationMinutes,
        }).catch(() => null)
      : null;

  return NextResponse.json(
    {
      ticketNumber: row.entry.ticketNumber,
      status: row.entry.status,
      position: Math.max(1, Number(ahead?.value ?? 1)),
      estimatedWaitMinutes: estimate ? estimate.waitMinutes : Math.max(0, (Number(ahead?.value ?? 1) - 1) * 12),
      bookedAhead: estimate?.delayedByBooking ?? false,
      businessName: row.businessName,
      servingNumber: serving?.ticketNumber ?? null,
      waiting: Number(waiting?.value ?? 0),
    },
    { headers: CACHE_HEADERS },
  );
}
