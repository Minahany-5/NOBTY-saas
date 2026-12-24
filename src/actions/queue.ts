"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, customers, queueEntries, services, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { logAudit, trackEvent } from "@/lib/audit";
import { queueNotification, queueCalledMessage } from "@/lib/notify";
import { resolveLocale } from "@/lib/locale";
import { DEFAULT_SERVICE_MINUTES, estimateQueueStart } from "@/lib/queue-estimate";

/**
 * Re-numbers the line and refreshes every estimate. The wait is measured against
 * the calendar, not a flat 12 minutes per person: a confirmed booking inside a
 * walk-in's window pushes that walk-in back instead of double-booking the chair.
 */
async function refreshPositions(businessId: string): Promise<void> {
  const now = new Date();
  const [waiting, bookingRows, staffRows] = await Promise.all([
    db
      .select({
        id: queueEntries.id,
        staffId: queueEntries.staffId,
        durationMinutes: queueEntries.durationMinutes,
        serviceDuration: services.durationMinutes,
      })
      .from(queueEntries)
      .leftJoin(services, eq(services.id, queueEntries.serviceId))
      .where(and(eq(queueEntries.businessId, businessId), eq(queueEntries.status, "waiting")))
      .orderBy(asc(queueEntries.joinedAt)),
    db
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
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(and(eq(staff.businessId, businessId), eq(staff.isActive, true))),
  ]);

  if (waiting.length === 0) return;

  const tickets = waiting.map((row) => ({
    staffId: row.staffId,
    durationMinutes: row.durationMinutes ?? row.serviceDuration ?? DEFAULT_SERVICE_MINUTES,
  }));
  const activeStaff = Number(staffRows[0]?.count ?? 1);

  await Promise.all(
    waiting.map((row, index) => {
      const estimate = estimateQueueStart({
        now,
        staffId: row.staffId,
        serviceMinutes: tickets[index].durationMinutes,
        waitingAhead: tickets.slice(0, index),
        bookings: bookingRows,
        activeStaff,
      });
      return db
        .update(queueEntries)
        .set({ position: index + 1, estimatedWaitMinutes: estimate.waitMinutes })
        .where(eq(queueEntries.id, row.id));
    }),
  );
}

async function finishEntry(businessId: string, id: string, status: "done" | "no_show" | "cancelled"): Promise<void> {
  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select({
        id: queueEntries.id,
        status: queueEntries.status,
        customerId: queueEntries.customerId,
        serviceId: queueEntries.serviceId,
        price: queueEntries.price,
      })
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, businessId)))
      .limit(1);
    if (!entry) return;

    await tx.update(queueEntries).set({ status, completedAt: new Date() }).where(eq(queueEntries.id, entry.id));

    // A served walk-in is a paying customer: count the visit and the money, the
    // same way completing an appointment does. Guarded by the previous status so
    // a double click cannot count the same ticket twice.
    if (status !== "done" || entry.status === "done") return;
    let price = entry.price === null ? null : Number(entry.price);
    if (price === null && entry.serviceId) {
      const [service] = await tx
        .select({ price: services.price })
        .from(services)
        .where(eq(services.id, entry.serviceId))
        .limit(1);
      price = service ? Number(service.price) : null;
    }
    if (price === null) return;
    await tx
      .update(customers)
      .set({
        visits: sql`${customers.visits} + 1`,
        totalSpent: sql`${customers.totalSpent} + ${price}`,
        loyaltyPoints: sql`${customers.loyaltyPoints} + ${Math.max(1, Math.floor(price / 10))}`,
        lastVisitAt: new Date(),
      })
      .where(eq(customers.id, entry.customerId));
  });
  await refreshPositions(businessId);
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

export async function callNextAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const branchId = String(formData.get("branchId") ?? "");

  const [next] = await db
    .select({ id: queueEntries.id, customerId: queueEntries.customerId, ticketNumber: queueEntries.ticketNumber })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, ctx.business.id),
        eq(queueEntries.status, "waiting"),
        ctx.membership.branchId ? eq(queueEntries.branchId, ctx.membership.branchId) : sql`true`,
      ),
    )
    .orderBy(asc(queueEntries.joinedAt))
    .limit(1);

  if (!next) {
    revalidatePath("/dashboard/queue");
    return;
  }

  await db
    .update(queueEntries)
    .set({ status: "called", calledAt: new Date(), position: 0 })
    .where(eq(queueEntries.id, next.id));

  const [customer] = await db
    .select({ phone: customers.phone, name: customers.name, email: customers.email })
    .from(customers)
    .where(eq(customers.id, next.customerId))
    .limit(1);

  if (customer) {
    const locale = await resolveLocale();
    const message = queueCalledMessage({
      businessName: ctx.business.name,
      ticketNumber: next.ticketNumber,
      locale,
    });
    await queueNotification({
      businessId: ctx.business.id,
      customerId: next.customerId,
      channel: "whatsapp",
      template: "queue_called",
      to: customer.phone,
      subject: null,
      body: message.body,
      dedupeKey: `queue-called:${next.id}`,
    }).catch(() => undefined);
  }

  await refreshPositions(ctx.business.id);
  await trackEvent({ businessId: ctx.business.id, name: "queue_called", props: { ticket: next.ticketNumber } });
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "queue.called",
    entity: "queue_entry",
    entityId: next.id,
    meta: { ticket: next.ticketNumber, branchId: branchId || null },
  });
  revalidatePath("/dashboard/queue");
}

export async function startServiceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  await db
    .update(queueEntries)
    .set({ status: "serving" })
    .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)));
  revalidatePath("/dashboard/queue");
}

export async function completeQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await finishEntry(ctx.business.id, String(formData.get("id") ?? ""), "done");
}

export async function queueNoShowAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await finishEntry(ctx.business.id, String(formData.get("id") ?? ""), "no_show");
}

export async function removeQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await finishEntry(ctx.business.id, String(formData.get("id") ?? ""), "cancelled");
}

export async function assignStaffAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const staffId = String(formData.get("staffId") ?? "");
  if (!staffId) return;
  const [member] = await db
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.id, staffId), eq(staff.businessId, ctx.business.id)))
    .limit(1);
  if (!member) return;
  await db
    .update(queueEntries)
    .set({ staffId: member.id })
    .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)));
  revalidatePath("/dashboard/queue");
}

/**
 * The amount actually charged for a walk-in ticket. It starts as a snapshot of
 * the service price; the front desk can correct it (discount, add-on) before the
 * ticket is closed, which is what revenue then reports.
 */
export async function setTicketPriceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const raw = Number(String(formData.get("price") ?? "").replace(",", "."));
  if (!id || !Number.isFinite(raw) || raw < 0 || raw > 100_000) return;

  const [entry] = await db
    .select({ id: queueEntries.id, status: queueEntries.status, price: queueEntries.price })
    .from(queueEntries)
    .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
    .limit(1);
  // Once a ticket is closed its amount is part of the books — edits stop here.
  if (!entry || entry.status === "done") return;

  await db
    .update(queueEntries)
    .set({ price: raw.toFixed(2) })
    .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)));
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "queue.price_updated",
    entity: "queue_entry",
    entityId: id,
    meta: { from: entry.price, to: raw },
  });
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

export async function clearQueueAction(): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await db
    .update(queueEntries)
    .set({ status: "cancelled", completedAt: new Date() })
    .where(
      and(eq(queueEntries.businessId, ctx.business.id), inArray(queueEntries.status, ["waiting", "called"])),
    );
  revalidatePath("/dashboard/queue");
}
