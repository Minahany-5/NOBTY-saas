import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, customers, queueEntries, services, staff } from "@/db/schema";
import {
  DEFAULT_SERVICE_MINUTES,
  estimateQueueStart,
  type QueueEstimate,
} from "./queue-estimate-core";

export { estimateQueueStart } from "./queue-estimate-core";
export { DEFAULT_SERVICE_MINUTES } from "./queue-estimate-core";
export type { QueueBooking, QueueEstimate, QueueTicketAhead } from "./queue-estimate-core";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Loads the pieces `estimateQueueStart` needs for one business (optionally for
 * one staff member / one service) and runs the simulation.
 */
export async function estimateQueueWait(
  executor: Executor,
  businessId: string,
  options: { staffId?: string | null; serviceId?: string | null; now?: Date } = {},
): Promise<QueueEstimate> {
  const now = options.now ?? new Date();
  const horizon = new Date(now.getTime() + 12 * 60 * 60 * 1000);

  const [waitingRows, bookingRows, staffRows, serviceRow] = await Promise.all([
    executor
      .select({
        staffId: queueEntries.staffId,
        durationMinutes: queueEntries.durationMinutes,
        serviceDuration: services.durationMinutes,
      })
      .from(queueEntries)
      .leftJoin(services, eq(services.id, queueEntries.serviceId))
      .where(and(eq(queueEntries.businessId, businessId), eq(queueEntries.status, "waiting")))
      .orderBy(queueEntries.joinedAt)
      .limit(100),
    executor
      .select({ staffId: appointments.staffId, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .where(
        and(
          eq(appointments.businessId, businessId),
          inArray(appointments.status, ["pending", "confirmed"]),
          gte(appointments.startsAt, new Date(now.getTime() - 6 * 60 * 60 * 1000)),
          lte(appointments.startsAt, horizon),
        ),
      )
      .orderBy(appointments.startsAt)
      .limit(200),
    executor
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(and(eq(staff.businessId, businessId), eq(staff.isActive, true))),
    options.serviceId
      ? executor
          .select({ durationMinutes: services.durationMinutes })
          .from(services)
          .where(and(eq(services.id, options.serviceId), eq(services.businessId, businessId)))
          .limit(1)
      : Promise.resolve([] as { durationMinutes: number }[]),
  ]);

  return estimateQueueStart({
    now,
    serviceMinutes: serviceRow[0]?.durationMinutes ?? DEFAULT_SERVICE_MINUTES,
    staffId: options.staffId ?? null,
    waitingAhead: waitingRows.map((row) => ({
      staffId: row.staffId,
      durationMinutes: row.durationMinutes ?? row.serviceDuration ?? DEFAULT_SERVICE_MINUTES,
    })),
    bookings: bookingRows.map((row) => ({ staffId: row.staffId, startsAt: row.startsAt, endsAt: row.endsAt })),
    activeStaff: Number(staffRows[0]?.count ?? 1),
  });
}

/**
 * Live estimate for one specific ticket: only the tickets that joined before it
 * count as "ahead", and confirmed bookings still push it back.
 */
export async function estimateWaitForTicket(
  executor: Executor,
  businessId: string,
  ticket: { joinedAt: Date; staffId: string | null; durationMinutes: number | null; serviceDuration?: number | null },
  now = new Date(),
): Promise<QueueEstimate> {
  const [ahead, bookingRows, staffRows] = await Promise.all([
    executor
      .select({
        staffId: queueEntries.staffId,
        durationMinutes: queueEntries.durationMinutes,
        serviceDuration: services.durationMinutes,
      })
      .from(queueEntries)
      .leftJoin(services, eq(services.id, queueEntries.serviceId))
      .where(
        and(
          eq(queueEntries.businessId, businessId),
          eq(queueEntries.status, "waiting"),
          lte(queueEntries.joinedAt, ticket.joinedAt),
        ),
      )
      .orderBy(queueEntries.joinedAt)
      .limit(100),
    executor
      .select({ staffId: appointments.staffId, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .where(
        and(
          eq(appointments.businessId, businessId),
          inArray(appointments.status, ["pending", "confirmed"]),
          gte(appointments.startsAt, new Date(now.getTime() - 6 * 60 * 60 * 1000)),
          lte(appointments.startsAt, new Date(now.getTime() + 12 * 60 * 60 * 1000)),
        ),
      )
      .orderBy(appointments.startsAt)
      .limit(200),
    executor
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(and(eq(staff.businessId, businessId), eq(staff.isActive, true))),
  ]);

  return estimateQueueStart({
    now,
    staffId: ticket.staffId,
    serviceMinutes: ticket.durationMinutes ?? ticket.serviceDuration ?? DEFAULT_SERVICE_MINUTES,
    waitingAhead: ahead.map((row) => ({
      staffId: row.staffId,
      durationMinutes: row.durationMinutes ?? row.serviceDuration ?? DEFAULT_SERVICE_MINUTES,
    })),
    bookings: bookingRows.map((row) => ({ staffId: row.staffId, startsAt: row.startsAt, endsAt: row.endsAt })),
    activeStaff: Number(staffRows[0]?.count ?? 1),
  });
}

/** Bookings due soon, used to warn the front desk before calling the next ticket. */
export async function upcomingBookings(businessId: string, withinMinutes = 120) {
  const now = new Date();
  return db
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      customerName: customers.name,
      serviceName: services.name,
      staffName: staff.name,
    })
    .from(appointments)
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .leftJoin(staff, eq(staff.id, appointments.staffId))
    .where(
      and(
        eq(appointments.businessId, businessId),
        inArray(appointments.status, ["pending", "confirmed"]),
        gte(appointments.startsAt, now),
        lte(appointments.startsAt, new Date(now.getTime() + withinMinutes * 60_000)),
      ),
    )
    .orderBy(appointments.startsAt)
    .limit(20);
}

/** Tickets that still occupy a chair. */
export async function activeQueueTickets(businessId: string) {
  return db
    .select({
      id: queueEntries.id,
      ticketNumber: queueEntries.ticketNumber,
      status: queueEntries.status,
      staffId: queueEntries.staffId,
      price: queueEntries.price,
    })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, businessId),
        inArray(queueEntries.status, ["waiting", "called", "serving"]),
      ),
    )
    .orderBy(queueEntries.joinedAt)
    .limit(100);
}
