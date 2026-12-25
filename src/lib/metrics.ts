import "server-only";
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, customers, queueEntries, servicePayments, services, staff } from "@/db/schema";
import type { Business } from "@/db/schema";
import { endOfDayUtc, monthRange, startOfDayUtc } from "./time";
import { summarise } from "./payments-core";

export type MonthStats = {
  /** Money actually collected this month, from the ledger when it has rows. */
  revenueMonth: number;
  /** What the customers should have paid (quotes after discounts and surcharges). */
  expectedMonth: number;
  /** Still owed on this month's bills. */
  outstandingMonth: number;
  /** True when revenueMonth came from the ledger rather than legacy price columns. */
  revenueFromLedger: boolean;
  /** Part of revenueMonth that came from served walk-ins (QR queue), not bookings. */
  walkInRevenue: number;
  walkIns: number;
  bookingsMonth: number;
  completed: number;
  cancelled: number;
  noShow: number;
  pending: number;
  newCustomers: number;
  waitingNow: number;
  utilisationToday: number;
  todayBookings: number;
  staffCount: number;
  totalCustomers: number;
  topServices: { name: string; count: number; revenue: number }[];
  topStaff: { name: string; count: number }[];
  byDay: { day: string; count: number }[];
};

export async function monthStats(business: Business, now = new Date()): Promise<MonthStats> {
  const tz = business.timezone;
  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const { start: monthStart, first } = monthRange(todayKey, tz);
  const todayStart = startOfDayUtc(todayKey, tz);
  const todayEnd = endOfDayUtc(todayKey, tz);

  const [revenueRow] = await db
    .select({ total: sql<string>`coalesce(sum(${appointments.price}), 0)` })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, business.id),
        eq(appointments.status, "completed"),
        gte(appointments.startsAt, monthStart),
      ),
    );

  // Walk-ins served through the QR queue are customers too: their ticket snapshots
  // the service price, and the money counts once the ticket is marked done.
  const [walkInRow] = await db
    .select({
      total: sql<string>`coalesce(sum(${queueEntries.price}), 0)`,
      count: sql<number>`count(*)::int`,
    })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, business.id),
        eq(queueEntries.status, "done"),
        gte(queueEntries.completedAt, monthStart),
      ),
    );

  const statusRows = await db
    .select({ status: appointments.status, count: sql<number>`count(*)::int` })
    .from(appointments)
    .where(and(eq(appointments.businessId, business.id), gte(appointments.startsAt, monthStart)))
    .groupBy(appointments.status);

  const [todayRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, business.id),
        gte(appointments.startsAt, todayStart),
        lt(appointments.startsAt, todayEnd),
        inArray(appointments.status, ["pending", "confirmed", "completed"]),
      ),
    );

  const [customerRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(customers)
    .where(eq(customers.businessId, business.id));

  const [newCustomerRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(customers)
    .where(and(eq(customers.businessId, business.id), gte(customers.createdAt, monthStart)));

  const [queueRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, business.id),
        inArray(queueEntries.status, ["waiting", "called", "serving"]),
      ),
    );

  const [staffRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(staff)
    .where(and(eq(staff.businessId, business.id), eq(staff.isActive, true)));

  const [bookedMinutesRow] = await db
    .select({ minutes: sql<number>`coalesce(sum(extract(epoch from (${appointments.endsAt} - ${appointments.startsAt})) / 60), 0)::int` })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, business.id),
        gte(appointments.startsAt, todayStart),
        lt(appointments.startsAt, todayEnd),
        inArray(appointments.status, ["pending", "confirmed", "completed"]),
      ),
    );

  const topServiceRows = await db
    .select({
      name: sql<string>`coalesce(${services.name}, 'Deleted service')`,
      count: sql<number>`count(*)::int`,
      revenue: sql<string>`coalesce(sum(${appointments.price}), 0)`,
    })
    .from(appointments)
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(
      and(
        eq(appointments.businessId, business.id),
        gte(appointments.startsAt, monthStart),
        ne(appointments.status, "cancelled"),
      ),
    )
    .groupBy(services.name)
    .orderBy(desc(sql`count(*)`))
    .limit(5);

  const topStaffRows = await db
    .select({
      name: sql<string>`coalesce(${staff.name}, 'Unassigned')`,
      count: sql<number>`count(*)::int`,
    })
    .from(appointments)
    .leftJoin(staff, eq(staff.id, appointments.staffId))
    .where(
      and(
        eq(appointments.businessId, business.id),
        gte(appointments.startsAt, monthStart),
        ne(appointments.status, "cancelled"),
      ),
    )
    .groupBy(staff.name)
    .orderBy(desc(sql`count(*)`))
    .limit(5);

  // The day bucket is computed in a subquery on purpose: Postgres cannot prove that a
  // parameterised GROUP BY expression is the same expression as the one in SELECT
  // (each ${tz} becomes a different placeholder), so grouping over the plain column
  // name keeps the query valid on every server. See "column must appear in the
  // GROUP BY clause" (SQLSTATE 42803).
  const bookingsByDay = db
    .select({
      day: sql<string>`to_char(${appointments.startsAt} at time zone ${tz}, 'YYYY-MM-DD')`.as("day"),
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, business.id),
        gte(appointments.startsAt, monthStart),
        sql`${appointments.status} <> 'cancelled'`,
      ),
    )
    .as("bookings_by_day");

  const byDayRows = await db
    .select({ day: sql<string>`day`, count: sql<number>`count(*)::int` })
    .from(bookingsByDay)
    .groupBy(sql`day`)
    .orderBy(sql`day`);

  const statusCount = (status: string) => Number(statusRows.find((r) => r.status === status)?.count ?? 0);
  const staffCount = Number(staffRow?.count ?? 0);
  const capacityMinutes = Math.max(1, staffCount) * 12 * 60;

  void first;
  const walkInRevenue = Number(walkInRow?.total ?? 0);

  // The ledger is the source of truth for money. It only falls back to the price
  // columns for months that predate it (or a business that never recorded a row),
  // so historical reports do not suddenly read zero.
  const ledgerRows = await db
    .select({
      kind: servicePayments.kind,
      method: servicePayments.method,
      amount: servicePayments.amount,
      expectedAmount: servicePayments.expectedAmount,
      status: servicePayments.status,
      queueEntryId: servicePayments.queueEntryId,
      appointmentId: servicePayments.appointmentId,
    })
    .from(servicePayments)
    .where(and(eq(servicePayments.businessId, business.id), gte(servicePayments.recordedAt, monthStart)));

  const ledger = summarise(
    ledgerRows.map((row) => ({
      kind: row.kind as "charge" | "refund" | "adjustment" | "surcharge",
      method: row.method as "cash" | "card" | "instapay" | "wallet" | "other",
      amount: row.amount,
      expectedAmount: row.expectedAmount,
      status: row.status === "voided" ? ("voided" as const) : ("recorded" as const),
      billId: row.queueEntryId ?? row.appointmentId ?? null,
    })),
  );
  const legacyRevenue = Number(revenueRow?.total ?? 0) + walkInRevenue;
  const revenueFromLedger = ledger.rows > 0;
  return {
    revenueMonth: revenueFromLedger ? ledger.collected : legacyRevenue,
    expectedMonth: revenueFromLedger ? ledger.expected : legacyRevenue,
    outstandingMonth: ledger.outstanding,
    revenueFromLedger,
    walkInRevenue,
    walkIns: Number(walkInRow?.count ?? 0),
    bookingsMonth: statusRows.reduce((sum, row) => sum + Number(row.count), 0),
    completed: statusCount("completed"),
    cancelled: statusCount("cancelled"),
    noShow: statusCount("no_show"),
    pending: statusCount("pending"),
    newCustomers: Number(newCustomerRow?.count ?? 0),
    waitingNow: Number(queueRow?.count ?? 0),
    utilisationToday: Math.min(100, Math.round((Number(bookedMinutesRow?.minutes ?? 0) / capacityMinutes) * 100)),
    todayBookings: Number(todayRow?.count ?? 0),
    staffCount,
    totalCustomers: Number(customerRow?.count ?? 0),
    topServices: topServiceRows.map((row) => ({
      name: row.name,
      count: Number(row.count),
      revenue: Number(row.revenue),
    })),
    topStaff: topStaffRows.map((row) => ({ name: row.name, count: Number(row.count) })),
    byDay: byDayRows.map((row) => ({ day: row.day, count: Number(row.count) })),
  };
}
