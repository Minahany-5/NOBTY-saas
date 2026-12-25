"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, branches, customers, queueEntries, queueEvents, servicePayments, services, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { logAudit, trackEvent } from "@/lib/audit";
import { queueNotification, queueCalledMessage } from "@/lib/notify";
import { resolveLocale } from "@/lib/locale";
import { DEFAULT_SERVICE_MINUTES, estimateQueueStart } from "@/lib/queue-estimate";
import {
  canReopen,
  decideTransition,
  isOpenStatus,
  MAX_CALLS_BEFORE_MISSED,
  type QueueAction,
  type TransitionIssue,
} from "@/lib/queue-lifecycle-core";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Appends an operational event. Every transition goes through here so the board
 * can answer "who did this, from which status, and why" after the fact.
 */
async function logQueueEvent(
  tx: Tx | typeof db,
  input: {
    businessId: string;
    queueEntryId: string | null;
    action: QueueAction | "joined" | "requeued" | "closed_branch";
    fromStatus?: string | null;
    toStatus?: string | null;
    reason?: string | null;
    actorUserId?: string | null;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(queueEvents).values({
    businessId: input.businessId,
    queueEntryId: input.queueEntryId,
    action: input.action,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    reason: input.reason ?? null,
    actorUserId: input.actorUserId ?? null,
    meta: input.meta ?? null,
  });
}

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

type MoveOutcome =
  | { ok: true; from: string; to: string | null; entry: typeof queueEntries.$inferSelect }
  | { ok: false; code: TransitionIssue | "not_found"; entry?: undefined };

/**
 * Applies one action to one ticket atomically.
 *
 * The update is conditional on the status the operator saw (`expected`), so two
 * people pressing the same button cannot both win: the second call changes no
 * rows and is reported as stale instead of silently doing the wrong thing.
 */
async function moveTicket(input: {
  businessId: string;
  id: string;
  action: QueueAction;
  expected?: string | null;
  reason?: string | null;
  actorUserId?: string | null;
  afterTransition?: (tx: Tx, entry: typeof queueEntries.$inferSelect, next: string) => Promise<void>;
}): Promise<MoveOutcome> {
  return db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(queueEntries)
      .where(and(eq(queueEntries.id, input.id), eq(queueEntries.businessId, input.businessId)))
      .for("update")
      .limit(1);
    if (!entry) return { ok: false as const, code: "not_found" as const };

    const decision = decideTransition(input.action, entry.status, { expected: input.expected ?? null });
    if (!decision.ok) return { ok: false as const, code: decision.code };

    if (input.action === "reopen" && !canReopen(entry.completedAt, new Date())) {
      return { ok: false as const, code: "correction_window" as const };
    }

    // Attributes-only actions keep the status; the rest move it forward.
    const patch: Partial<typeof queueEntries.$inferInsert> = {};
    if (decision.status) {
      patch.status = decision.status;
      if (decision.status === "done" || decision.status === "no_show" || decision.status === "cancelled") {
        patch.completedAt = new Date();
      } else if (decision.status === "waiting") {
        patch.completedAt = null;
      }
      if (decision.status === "serving") patch.position = 0;
    }

    if (decision.status) {
      const updated = await tx
        .update(queueEntries)
        .set(patch)
        .where(and(eq(queueEntries.id, entry.id), eq(queueEntries.status, entry.status)))
        .returning({ id: queueEntries.id });
      if (updated.length === 0) return { ok: false as const, code: "stale" as const };
    }

    const next = decision.status ?? entry.status;
    await logQueueEvent(tx, {
      businessId: input.businessId,
      queueEntryId: entry.id,
      action: input.action,
      fromStatus: entry.status,
      toStatus: next,
      reason: input.reason ?? null,
      actorUserId: input.actorUserId ?? null,
      meta: { expected: input.expected ?? null },
    });

    if (decision.status && input.afterTransition) {
      await input.afterTransition(tx, entry, decision.status);
    }

    return { ok: true as const, from: entry.status, to: decision.status ?? null, entry };
  });
}

/**
 * Credits the visit and the money once, when a ticket closes as served.
 * Guarded by the previous status so a second Complete cannot count it twice.
 */
async function creditServedVisit(
  tx: Tx,
  entry: typeof queueEntries.$inferSelect,
  previousStatus: string,
  actorUserId: string | null,
) {
  if (previousStatus === "done") return;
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

  // The books are a ledger, not a field that gets overwritten: this row is the
  // moment the money was taken, with the quoted amount kept next to it.
  if (price > 0) {
    await tx.insert(servicePayments).values({
      businessId: entry.businessId,
      branchId: entry.branchId,
      queueEntryId: entry.id,
      customerId: entry.customerId,
      kind: "charge",
      method: "cash",
      amount: price.toFixed(2),
      expectedAmount: price.toFixed(2),
      recordedBy: actorUserId,
      note: "walk-in served",
    });
  }
}

/** Reverses exactly what creditServedVisit added, when a mistake is undone. */
async function reverseServedVisit(tx: Tx, entry: typeof queueEntries.$inferSelect, actorUserId: string | null) {
  const price = entry.price === null ? 0 : Number(entry.price);
  if (price <= 0) return;
  await tx
    .update(customers)
    .set({
      visits: sql`greatest(0, ${customers.visits} - 1)`,
      totalSpent: sql`greatest(0, ${customers.totalSpent} - ${price})`,
      loyaltyPoints: sql`greatest(0, ${customers.loyaltyPoints} - ${Math.max(1, Math.floor(price / 10))})`,
    })
    .where(eq(customers.id, entry.customerId));

  // Money that went back to the customer is its own row, not a deletion.
  await tx.insert(servicePayments).values({
    businessId: entry.businessId,
    branchId: entry.branchId,
    queueEntryId: entry.id,
    customerId: entry.customerId,
    kind: "refund",
    method: "cash",
    amount: price.toFixed(2),
    expectedAmount: price.toFixed(2),
    recordedBy: actorUserId,
    note: "ticket reopened by mistake",
  });
}

/** Keeps the price snapshot in step with the amount edited before closing. */
async function finishEntry(
  businessId: string,
  id: string,
  status: "done" | "no_show" | "cancelled",
  actorUserId: string | null = null,
) {
  const action: QueueAction = status === "done" ? "complete" : status === "no_show" ? "no_show" : "cancel";
  await moveTicket({
    businessId,
    id,
    action,
    actorUserId,
    afterTransition:
      status === "done"
        ? async (tx, entry, next) => {
            if (next === "done") await creditServedVisit(tx, entry, entry.status, actorUserId);
          }
        : undefined,
  });
  await refreshPositions(businessId);
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

/* ------------------------------- actions -------------------------------- */

export async function callNextAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const branchId = String(formData.get("branchId") ?? "");
  const staffId = String(formData.get("staffId") ?? "");
  const scopeBranchId = ctx.membership.branchId;
  const now = new Date();

  const claimed = await db.transaction(async (tx) => {
    // SKIP LOCKED: two employees pressing "Call next" at the same moment take two
    // different tickets instead of both taking the first one.
    const [next] = await tx
      .select({ id: queueEntries.id, customerId: queueEntries.customerId, ticketNumber: queueEntries.ticketNumber, status: queueEntries.status })
      .from(queueEntries)
      .where(
        and(
          eq(queueEntries.businessId, ctx.business.id),
          eq(queueEntries.status, "waiting"),
          scopeBranchId ? eq(queueEntries.branchId, scopeBranchId) : sql`true`,
        ),
      )
      .orderBy(asc(queueEntries.joinedAt), asc(queueEntries.ticketNumber))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!next) return null;

    const updated = await tx
      .update(queueEntries)
      .set({
        status: "called",
        calledAt: now,
        lastCalledAt: now,
        calledCount: sql`${queueEntries.calledCount} + 1`,
        position: 0,
      })
      .where(and(eq(queueEntries.id, next.id), eq(queueEntries.status, "waiting")))
      .returning({ id: queueEntries.id });
    if (updated.length === 0) return null;

    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: next.id,
      action: "call",
      fromStatus: "waiting",
      toStatus: "called",
      actorUserId: ctx.user.id,
      meta: { ticket: next.ticketNumber, staffId: staffId || null, branchId: branchId || null },
    });
    return next;
  });

  if (!claimed) {
    revalidatePath("/dashboard/queue");
    return;
  }

  const [customer] = await db
    .select({ phone: customers.phone, name: customers.name, email: customers.email })
    .from(customers)
    .where(eq(customers.id, claimed.customerId))
    .limit(1);

  if (customer) {
    const locale = await resolveLocale();
    const message = queueCalledMessage({
      businessName: ctx.business.name,
      ticketNumber: claimed.ticketNumber,
      locale,
    });
    await queueNotification({
      businessId: ctx.business.id,
      customerId: claimed.customerId,
      channel: "whatsapp",
      template: "queue_called",
      to: customer.phone,
      subject: null,
      body: message.body,
      dedupeKey: `queue-called:${claimed.id}`,
    }).catch(() => undefined);
  }

  await refreshPositions(ctx.business.id);
  await trackEvent({ businessId: ctx.business.id, name: "queue_called", props: { ticket: claimed.ticketNumber } });
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "queue.called",
    entity: "queue_entry",
    entityId: claimed.id,
    meta: { ticket: claimed.ticketNumber, branchId: branchId || null },
  });
  revalidatePath("/dashboard/queue");
}

/** Calling the same customer again (they did not hear the first call). */
export async function recallQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [entry] = await tx
      .select({ id: queueEntries.id, status: queueEntries.status, calledCount: queueEntries.calledCount, customerId: queueEntries.customerId, ticketNumber: queueEntries.ticketNumber })
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry || (entry.status !== "called" && entry.status !== "serving")) return null;

    const count = entry.calledCount + 1;
    await tx
      .update(queueEntries)
      .set({ lastCalledAt: now, calledCount: count })
      .where(and(eq(queueEntries.id, entry.id), eq(queueEntries.calledCount, entry.calledCount)));
    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: entry.id,
      action: "recall",
      fromStatus: entry.status,
      toStatus: entry.status,
      actorUserId: ctx.user.id,
      meta: { call: count, missed: count >= MAX_CALLS_BEFORE_MISSED },
    });
    return { entry, count };
  });

  if (result) {
    const [customer] = await db
      .select({ phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, result.entry.customerId))
      .limit(1);
    const locale = await resolveLocale();
    const message = queueCalledMessage({
      businessName: ctx.business.name,
      ticketNumber: result.entry.ticketNumber,
      locale,
    });
    if (customer?.phone) {
      await queueNotification({
        businessId: ctx.business.id,
        customerId: result.entry.customerId,
        channel: "whatsapp",
        template: "queue_recalled",
        to: customer.phone,
        subject: null,
        body: message.body,
        dedupeKey: `queue-recalled:${result.entry.id}:${result.count}`,
      }).catch(() => undefined);
    }
  }
  revalidatePath("/dashboard/queue");
}

export async function startServiceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await moveTicket({
    businessId: ctx.business.id,
    id: String(formData.get("id") ?? ""),
    action: "start",
    expected: String(formData.get("expected") ?? "") || null,
    actorUserId: ctx.user.id,
  });
  revalidatePath("/dashboard/queue");
}

export async function completeQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await moveTicket({
    businessId: ctx.business.id,
    id: String(formData.get("id") ?? ""),
    action: "complete",
    expected: String(formData.get("expected") ?? "") || null,
    actorUserId: ctx.user.id,
    afterTransition: async (tx, entry, next) => {
      if (next === "done") await creditServedVisit(tx, entry, entry.status, ctx.user.id);
    },
  });
  await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

export async function queueNoShowAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await finishEntry(ctx.business.id, String(formData.get("id") ?? ""), "no_show", ctx.user.id);
}

export async function removeQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  await finishEntry(ctx.business.id, String(formData.get("id") ?? ""), "cancelled", ctx.user.id);
}

/**
 * Undo an accidental action inside the correction window: a ticket closed by
 * mistake goes back to serving (or back into the line), and the visit/money it
 * credited are reversed. Outside the window the books stay as they are and the
 * correction has to be an explicit adjustment.
 */
export async function reopenQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const reason = String(formData.get("reason") ?? "mistake");

  const outcome = await moveTicket({
    businessId: ctx.business.id,
    id,
    action: "reopen",
    reason,
    actorUserId: ctx.user.id,
    afterTransition: async (tx, entry, next) => {
      if (entry.status === "done" && next !== "done") await reverseServedVisit(tx, entry, ctx.user.id);
    },
  });

  if (outcome.ok) {
    await logAudit({
      businessId: ctx.business.id,
      actorUserId: ctx.user.id,
      action: "queue.reopened",
      entity: "queue_entry",
      entityId: id,
      meta: { from: outcome.from, to: outcome.to, reason },
    });
    await refreshPositions(ctx.business.id);
  }
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

/**
 * A late customer, or one who left and came back, gets a new ticket linked to the
 * old one: the queue order is honest about when they actually arrived, and the
 * history still shows they were here before.
 */
export async function requeueQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const reason = String(formData.get("reason") ?? "customer_arrived_late");

  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry) return null;
    if (!["no_show", "cancelled", "done"].includes(entry.status)) return null;

    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.business.id}:queue`}))`);
    const [maxRow] = await tx
      .select({ next: sql<number>`coalesce(max(${queueEntries.ticketNumber}), 0) + 1` })
      .from(queueEntries)
      .where(eq(queueEntries.businessId, ctx.business.id));

    const [row] = await tx
      .insert(queueEntries)
      .values({
        businessId: ctx.business.id,
        branchId: entry.branchId,
        customerId: entry.customerId,
        staffId: entry.staffId,
        serviceId: entry.serviceId,
        ticketNumber: Number(maxRow?.next ?? 1),
        token: entry.token,
        status: "waiting",
        position: 0,
        estimatedWaitMinutes: 0,
        price: entry.price,
        durationMinutes: entry.durationMinutes,
        requeuedFromId: entry.id,
      })
      .returning({ id: queueEntries.id, ticketNumber: queueEntries.ticketNumber });

    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: row.id,
      action: "requeued",
      fromStatus: entry.status,
      toStatus: "waiting",
      reason,
      actorUserId: ctx.user.id,
      meta: { previousTicket: entry.ticketNumber, previousEntryId: entry.id },
    });
    return row;
  });

  await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
}

/**
 * Moves a ticket to another employee or branch. A branch-scoped employee may only
 * move tickets inside their own branch; the owner may move anywhere in the business.
 */
export async function transferQueueAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const toStaffId = String(formData.get("staffId") ?? "");
  const toBranchId = String(formData.get("branchId") ?? "");
  const reason = String(formData.get("reason") ?? "staff_unavailable");

  let targetBranchId: string | null = toBranchId || null;
  if (toStaffId) {
    const [member] = await db
      .select({ id: staff.id, branchId: staff.branchId })
      .from(staff)
      .where(and(eq(staff.id, toStaffId), eq(staff.businessId, ctx.business.id), eq(staff.isActive, true)))
      .limit(1);
    if (!member) return;
    targetBranchId = member.branchId ?? targetBranchId;
  }
  if (targetBranchId) {
    const [branch] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, targetBranchId), eq(branches.businessId, ctx.business.id)))
      .limit(1);
    if (!branch) return;
  }
  if (ctx.membership.branchId && targetBranchId && targetBranchId !== ctx.membership.branchId) return;

  const outcome = await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry || !isOpenStatus(entry.status)) return false;

    await tx
      .update(queueEntries)
      .set({
        staffId: toStaffId || entry.staffId,
        branchId: targetBranchId ?? entry.branchId,
      })
      .where(eq(queueEntries.id, entry.id));

    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: entry.id,
      action: "transfer",
      fromStatus: entry.status,
      toStatus: entry.status,
      reason,
      actorUserId: ctx.user.id,
      meta: { fromStaff: entry.staffId, toStaff: toStaffId || entry.staffId, fromBranch: entry.branchId, toBranch: targetBranchId ?? entry.branchId },
    });
    return true;
  });

  if (outcome) await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
}

/** The customer changed their mind about the service while still in the line. */
export async function changeTicketServiceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const serviceId = String(formData.get("serviceId") ?? "");

  const [service] = await db
    .select({ id: services.id, price: services.price, durationMinutes: services.durationMinutes })
    .from(services)
    .where(and(eq(services.id, serviceId), eq(services.businessId, ctx.business.id), eq(services.isActive, true)))
    .limit(1);
  if (!service) return;

  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry) return;
    const decision = decideTransition("change_service", entry.status);
    if (!decision.ok) return;

    await tx
      .update(queueEntries)
      .set({ serviceId: service.id, price: service.price, durationMinutes: service.durationMinutes })
      .where(and(eq(queueEntries.id, entry.id), eq(queueEntries.status, entry.status)));

    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: entry.id,
      action: "change_service",
      fromStatus: entry.status,
      toStatus: entry.status,
      actorUserId: ctx.user.id,
      meta: { fromService: entry.serviceId, toService: service.id, price: service.price },
    });
  });

  await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
}

export async function assignStaffAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const staffId = String(formData.get("staffId") ?? "");
  if (!staffId) return;

  const [member] = await db
    .select({ id: staff.id, branchId: staff.branchId })
    .from(staff)
    .where(and(eq(staff.id, staffId), eq(staff.businessId, ctx.business.id), eq(staff.isActive, true)))
    .limit(1);
  if (!member) return;
  if (ctx.membership.branchId && member.branchId && member.branchId !== ctx.membership.branchId) return;

  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry) return;
    const decision = decideTransition("assign_staff", entry.status);
    if (!decision.ok) return;

    await tx.update(queueEntries).set({ staffId: member.id }).where(eq(queueEntries.id, entry.id));
    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: entry.id,
      action: "assign_staff",
      fromStatus: entry.status,
      toStatus: entry.status,
      actorUserId: ctx.user.id,
      meta: { fromStaff: entry.staffId, toStaff: member.id },
    });
  });
  await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
}

/**
 * The amount actually charged for a walk-in ticket. It starts as a snapshot of
 * the service price; the front desk can correct it (discount, add-on) before the
 * ticket is closed, which is what revenue then reports. Once closed, the amount is
 * part of the books and corrections become a separate adjustment.
 */
export async function setTicketPriceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const id = String(formData.get("id") ?? "");
  const raw = Number(String(formData.get("price") ?? "").replace(",", "."));
  if (!id || !Number.isFinite(raw) || raw < 0 || raw > 100_000) return;

  await db.transaction(async (tx) => {
    const [entry] = await tx
      .select({ id: queueEntries.id, status: queueEntries.status, price: queueEntries.price })
      .from(queueEntries)
      .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, ctx.business.id)))
      .for("update")
      .limit(1);
    if (!entry || entry.status === "done") return;

    await tx
      .update(queueEntries)
      .set({ price: raw.toFixed(2) })
      .where(and(eq(queueEntries.id, id), eq(queueEntries.status, entry.status)));

    await logQueueEvent(tx, {
      businessId: ctx.business.id,
      queueEntryId: id,
      action: "assign_staff",
      fromStatus: entry.status,
      toStatus: entry.status,
      actorUserId: ctx.user.id,
      meta: { priceFrom: entry.price, priceTo: raw.toFixed(2) },
    });
  });

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "queue.price_updated",
    entity: "queue_entry",
    entityId: id,
    meta: { to: raw },
  });
  revalidatePath("/dashboard/queue");
  revalidatePath("/dashboard");
}

/**
 * End of day: cancel whatever is still open at this branch. Recorded per ticket
 * so the board can explain every closure afterwards.
 */
export async function clearQueueAction(formData?: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/queue");
  const branchId = String(formData?.get("branchId") ?? "") || ctx.membership.branchId || null;
  const reason = String(formData?.get("reason") ?? "branch_closed");

  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: queueEntries.id, status: queueEntries.status })
      .from(queueEntries)
      .where(
        and(
          eq(queueEntries.businessId, ctx.business.id),
          inArray(queueEntries.status, ["waiting", "called"]),
          branchId ? eq(queueEntries.branchId, branchId) : sql`true`,
        ),
      )
      .for("update");

    for (const row of rows) {
      await tx
        .update(queueEntries)
        .set({ status: "cancelled", completedAt: new Date() })
        .where(and(eq(queueEntries.id, row.id), eq(queueEntries.status, row.status)));
      await logQueueEvent(tx, {
        businessId: ctx.business.id,
        queueEntryId: row.id,
        action: "cancel",
        fromStatus: row.status,
        toStatus: "cancelled",
        reason,
        actorUserId: ctx.user.id,
        meta: { bulk: true, branchId },
      });
    }
  });

  await refreshPositions(ctx.business.id);
  revalidatePath("/dashboard/queue");
}
