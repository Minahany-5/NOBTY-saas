"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { customers, queueEntries, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { logAudit, trackEvent } from "@/lib/audit";
import { queueNotification, queueCalledMessage } from "@/lib/notify";
import { resolveLocale } from "@/lib/locale";

async function refreshPositions(businessId: string): Promise<void> {
  const waiting = await db
    .select({ id: queueEntries.id })
    .from(queueEntries)
    .where(and(eq(queueEntries.businessId, businessId), eq(queueEntries.status, "waiting")))
    .orderBy(asc(queueEntries.joinedAt));

  await Promise.all(
    waiting.map((row, index) =>
      db
        .update(queueEntries)
        .set({ position: index + 1, estimatedWaitMinutes: index * 12 })
        .where(eq(queueEntries.id, row.id)),
    ),
  );
}

async function finishEntry(businessId: string, id: string, status: "done" | "no_show" | "cancelled"): Promise<void> {
  await db
    .update(queueEntries)
    .set({ status, completedAt: new Date() })
    .where(and(eq(queueEntries.id, id), eq(queueEntries.businessId, businessId)));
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
