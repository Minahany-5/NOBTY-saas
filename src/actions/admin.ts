"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  businesses,
  businessMembers,
  payments,
  platformSettings,
  subscriptionPlans,
  subscriptions,
  users,
} from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { queueNotification } from "@/lib/notify";

export type AdminResult = { ok?: boolean; error?: string; message?: string };

function periodEnd(interval: string): Date {
  const days = interval === "yearly" ? 365 : 30;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

export async function approvePaymentAction(formData: FormData): Promise<void> {
  const admin = await requireSuperAdmin();
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;

  const [payment] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  if (!payment || payment.status !== "pending") return;

  await db.transaction(async (tx) => {
    await tx
      .update(payments)
      .set({ status: "approved", reviewedBy: admin.id, reviewedAt: new Date() })
      .where(eq(payments.id, id));

    await tx
      .update(subscriptions)
      .set({ status: "cancelled" })
      .where(and(eq(subscriptions.businessId, payment.businessId), eq(subscriptions.status, "active")));

    await tx.insert(subscriptions).values({
      businessId: payment.businessId,
      planId: payment.planId,
      status: "active",
      interval: payment.interval,
      currentPeriodStart: new Date(),
      currentPeriodEnd: periodEnd(payment.interval),
    });

    await tx
      .update(businesses)
      .set({ isActive: true, updatedAt: new Date() })
      .where(eq(businesses.id, payment.businessId));
  });

  const [owner] = await db
    .select({ email: users.email, name: users.name })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(and(eq(businessMembers.businessId, payment.businessId), eq(businessMembers.role, "owner")))
    .limit(1);

  if (owner) {
    await queueNotification({
      businessId: payment.businessId,
      channel: "email",
      template: "welcome",
      to: owner.email,
      subject: "Your NOBTY plan is active",
      body: `Hi ${owner.name}, we verified your payment (${payment.reference}) and your new plan is active. Thank you!`,
      dedupeKey: `payment-approved:${payment.id}`,
    }).catch(() => undefined);
  }

  await logAudit({
    businessId: payment.businessId,
    actorUserId: admin.id,
    action: "payment.approved",
    entity: "payment",
    entityId: payment.id,
    meta: { amount: payment.amount, planId: payment.planId },
  });
  revalidatePath("/admin");
  revalidatePath("/admin/payments");
}

export async function rejectPaymentAction(formData: FormData): Promise<void> {
  const admin = await requireSuperAdmin();
  const id = String(formData.get("id") ?? "");
  const note = String(formData.get("note") ?? "").slice(0, 300);
  if (!z.string().uuid().safeParse(id).success) return;

  const [payment] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  if (!payment || payment.status !== "pending") return;

  await db
    .update(payments)
    .set({ status: "rejected", reviewedBy: admin.id, reviewedAt: new Date(), note: note || null })
    .where(eq(payments.id, id));

  const [owner] = await db
    .select({ email: users.email })
    .from(businessMembers)
    .innerJoin(users, eq(users.id, businessMembers.userId))
    .where(and(eq(businessMembers.businessId, payment.businessId), eq(businessMembers.role, "owner")))
    .limit(1);

  if (owner) {
    await queueNotification({
      businessId: payment.businessId,
      channel: "email",
      template: "welcome",
      to: owner.email,
      subject: "We could not verify your NOBTY payment",
      body: `Reference ${payment.reference} could not be verified.${note ? ` Note from our team: ${note}` : ""} Please submit a new reference.`,
      dedupeKey: `payment-rejected:${payment.id}`,
    }).catch(() => undefined);
  }

  await logAudit({
    businessId: payment.businessId,
    actorUserId: admin.id,
    action: "payment.rejected",
    entity: "payment",
    entityId: payment.id,
    meta: { note },
  });
  revalidatePath("/admin/payments");
}

export async function savePlanAction(_prev: AdminResult, formData: FormData): Promise<AdminResult> {
  const admin = await requireSuperAdmin();
  const parsed = z
    .object({
      id: z.string().uuid().optional().or(z.literal("")),
      code: z.string().trim().min(2).max(30).regex(/^[a-z0-9-]+$/),
      name: z.string().trim().min(2).max(60),
      nameAr: z.string().trim().max(60).optional().or(z.literal("")),
      description: z.string().trim().max(300).optional().or(z.literal("")),
      priceMonthly: z.coerce.number().min(0),
      priceYearly: z.coerce.number().min(0),
      currency: z.string().trim().length(3),
      maxBranches: z.coerce.number().int().min(1).max(1000),
      maxStaff: z.coerce.number().int().min(1).max(5000),
      features: z.string().max(2000).optional().or(z.literal("")),
      isActive: z.coerce.boolean().optional(),
    })
    .safeParse({
      id: formData.get("id") ?? "",
      code: formData.get("code"),
      name: formData.get("name"),
      nameAr: formData.get("nameAr") ?? "",
      description: formData.get("description") ?? "",
      priceMonthly: formData.get("priceMonthly") ?? 0,
      priceYearly: formData.get("priceYearly") ?? 0,
      currency: (formData.get("currency") ?? "EGP").toString().toUpperCase(),
      maxBranches: formData.get("maxBranches") ?? 1,
      maxStaff: formData.get("maxStaff") ?? 1,
      features: formData.get("features") ?? "",
      isActive: formData.get("isActive") === "on",
    });
  if (!parsed.success) return { error: "invalid" };

  const values = {
    code: parsed.data.code,
    name: parsed.data.name,
    nameAr: parsed.data.nameAr || null,
    description: parsed.data.description || null,
    priceMonthly: parsed.data.priceMonthly.toFixed(2),
    priceYearly: parsed.data.priceYearly.toFixed(2),
    currency: parsed.data.currency,
    maxBranches: parsed.data.maxBranches,
    maxStaff: parsed.data.maxStaff,
    features: (parsed.data.features ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    isActive: parsed.data.isActive ?? true,
  };

  if (parsed.data.id) {
    await db.update(subscriptionPlans).set(values).where(eq(subscriptionPlans.id, parsed.data.id));
  } else {
    await db.insert(subscriptionPlans).values(values);
  }

  await logAudit({
    actorUserId: admin.id,
    action: parsed.data.id ? "plan.updated" : "plan.created",
    entity: "subscription_plan",
    entityId: parsed.data.id || undefined,
  });
  revalidatePath("/admin/plans");
  revalidatePath("/");
  return { ok: true, message: "saved" };
}

export async function toggleBusinessAction(formData: FormData): Promise<void> {
  const admin = await requireSuperAdmin();
  const id = String(formData.get("id") ?? "");
  const active = String(formData.get("active") ?? "") === "true";
  if (!z.string().uuid().safeParse(id).success) return;
  await db.update(businesses).set({ isActive: active, updatedAt: new Date() }).where(eq(businesses.id, id));
  await logAudit({
    businessId: id,
    actorUserId: admin.id,
    action: active ? "business.activated" : "business.suspended",
    entity: "business",
    entityId: id,
  });
  revalidatePath("/admin/businesses");
}

export async function savePlatformSettingsAction(_prev: AdminResult, formData: FormData): Promise<AdminResult> {
  const admin = await requireSuperAdmin();
  const paymentInstructions = String(formData.get("paymentInstructions") ?? "").slice(0, 2000);
  const supportEmail = String(formData.get("supportEmail") ?? "").slice(0, 180);
  const signupEnabled = formData.get("signupEnabled") === "on";

  await db
    .insert(platformSettings)
    .values({ key: "payment_instructions", value: { text: paymentInstructions }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: { text: paymentInstructions }, updatedAt: new Date() },
    });
  await db
    .insert(platformSettings)
    .values({ key: "support_email", value: { text: supportEmail }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: { text: supportEmail }, updatedAt: new Date() },
    });
  await db
    .insert(platformSettings)
    .values({ key: "signup_enabled", value: { enabled: signupEnabled }, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: { enabled: signupEnabled }, updatedAt: new Date() },
    });

  await logAudit({ actorUserId: admin.id, action: "platform.settings_updated" });
  revalidatePath("/admin/settings");
  return { ok: true, message: "saved" };
}

export async function grantSuperAdminAction(formData: FormData): Promise<void> {
  const admin = await requireSuperAdmin();
  const email = String(formData.get("email") ?? "").toLowerCase();
  if (!z.string().email().safeParse(email).success) return;
  await db.update(users).set({ role: "super_admin" }).where(sql`lower(${users.email}) = ${email}`);
  await logAudit({ actorUserId: admin.id, action: "user.super_admin_granted", meta: { email } });
  revalidatePath("/admin/users");
}
