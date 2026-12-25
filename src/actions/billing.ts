"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businessMembers, payments, subscriptionPlans, subscriptions, users } from "@/db/schema";
import { requireOwner } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { queueNotification } from "@/lib/notify";

export type BillingResult = { ok?: boolean; error?: string; message?: string };

export async function submitPaymentAction(_prev: BillingResult, formData: FormData): Promise<BillingResult> {
  const ctx = await requireOwner("/dashboard/billing");
  const parsed = z
    .object({
      planId: z.string().uuid(),
      interval: z.enum(["monthly", "yearly"]),
      method: z.enum(["instapay", "wallet", "bank"]),
      reference: z.string().trim().min(4).max(120),
    })
    .safeParse({
      planId: formData.get("planId"),
      interval: formData.get("interval") ?? "monthly",
      method: formData.get("method") ?? "instapay",
      reference: formData.get("reference"),
    });
  if (!parsed.success) return { error: "invalid" };

  const [plan] = await db
    .select()
    .from(subscriptionPlans)
    .where(and(eq(subscriptionPlans.id, parsed.data.planId), eq(subscriptionPlans.isActive, true)))
    .limit(1);
  if (!plan) return { error: "invalid" };

  const amount = parsed.data.interval === "monthly" ? plan.priceMonthly : plan.priceYearly;
  if (Number(amount) <= 0) return { error: "free" };

  const pending = await db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.businessId, ctx.business.id), eq(payments.status, "pending")))
    .limit(1);
  if (pending[0]) return { error: "pending" };

  const [subscription] = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.businessId, ctx.business.id), eq(subscriptions.status, "active")))
    .limit(1);

  await db.insert(payments).values({
    businessId: ctx.business.id,
    subscriptionId: subscription?.id ?? null,
    planId: plan.id,
    amount,
    currency: plan.currency,
    method: parsed.data.method,
    reference: parsed.data.reference,
    interval: parsed.data.interval,
    status: "pending",
    submittedBy: ctx.user.id,
  });

  const owners = await db
    .select({ email: users.email })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(and(eq(businessMembers.businessId, ctx.business.id), eq(businessMembers.role, "owner")));

  for (const owner of owners) {
    await queueNotification({
      businessId: ctx.business.id,
      channel: "email",
      template: "welcome",
      to: owner.email,
      subject: `Payment submitted — ${ctx.business.name}`,
      body: `We received your ${parsed.data.interval} payment reference ${parsed.data.reference}. Verification usually completes within one business day.`,
      dedupeKey: `payment-submitted:${ctx.business.id}:${parsed.data.reference}`,
    }).catch(() => undefined);
  }

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "payment.submitted",
    entity: "payment",
    meta: { plan: plan.code, interval: parsed.data.interval, method: parsed.data.method },
  });
  revalidatePath("/dashboard/billing");
  return { ok: true, message: "submitted" };
}

export async function selectFreePlanAction(): Promise<void> {
  const ctx = await requireOwner("/dashboard/billing");
  const [free] = await db
    .select({ id: subscriptionPlans.id })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, "free"))
    .limit(1);
  if (!free) return;

  await db.transaction(async (tx) => {
    await tx
      .update(subscriptions)
      .set({ status: "cancelled" })
      .where(and(eq(subscriptions.businessId, ctx.business.id), eq(subscriptions.status, "active")));
    await tx.insert(subscriptions).values({
      businessId: ctx.business.id,
      planId: free.id,
      status: "active",
      interval: "monthly",
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });
  });

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "subscription.downgraded",
    entity: "subscription",
  });
  revalidatePath("/dashboard/billing");
}
