"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { businessMembers, businesses, users } from "@/db/schema";
import { requireOwner } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { slugify } from "@/lib/security";
import { isValidTimeZone } from "@/lib/time";

export type SettingsResult = { ok?: boolean; error?: string; message?: string };

const businessSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
  description: z.string().trim().max(600).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  email: z.string().trim().email().optional().or(z.literal("")),
  address: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  timezone: z.string().trim().min(3).max(60),
  currency: z.string().trim().length(3),
  locale: z.enum(["en", "ar"]),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  cancellationWindowMinutes: z.coerce.number().int().min(0).max(10_080),
  slotIntervalMinutes: z.coerce.number().int().min(5).max(120),
  bookingEnabled: z.coerce.boolean().optional(),
  queueEnabled: z.coerce.boolean().optional(),
});

export async function updateBusinessAction(_prev: SettingsResult, formData: FormData): Promise<SettingsResult> {
  const ctx = await requireOwner("/dashboard/settings");
  const parsed = businessSchema.safeParse({
    name: formData.get("name"),
    slug: formData.get("slug"),
    description: formData.get("description") ?? "",
    phone: formData.get("phone") ?? "",
    email: formData.get("email") ?? "",
    address: formData.get("address") ?? "",
    city: formData.get("city") ?? "",
    timezone: formData.get("timezone") ?? ctx.business.timezone,
    currency: (formData.get("currency") ?? ctx.business.currency).toString().toUpperCase(),
    locale: formData.get("locale") ?? ctx.business.locale,
    brandColor: formData.get("brandColor") ?? ctx.business.brandColor,
    cancellationWindowMinutes: formData.get("cancellationWindowMinutes") ?? 120,
    slotIntervalMinutes: formData.get("slotIntervalMinutes") ?? 15,
    bookingEnabled: formData.get("bookingEnabled") === "on",
    queueEnabled: formData.get("queueEnabled") === "on",
  });

  if (!parsed.success) return { error: "invalid" };
  if (!isValidTimeZone(parsed.data.timezone)) return { error: "timezone" };

  const slug = slugify(parsed.data.slug);
  if (slug !== ctx.business.slug) {
    const [taken] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, slug)).limit(1);
    if (taken) return { error: "slug" };
  }

  await db
    .update(businesses)
    .set({
      name: parsed.data.name,
      slug,
      description: parsed.data.description || null,
      phone: parsed.data.phone || null,
      email: parsed.data.email || null,
      address: parsed.data.address || null,
      city: parsed.data.city || null,
      timezone: parsed.data.timezone,
      currency: parsed.data.currency,
      locale: parsed.data.locale,
      brandColor: parsed.data.brandColor,
      cancellationWindowMinutes: parsed.data.cancellationWindowMinutes,
      slotIntervalMinutes: parsed.data.slotIntervalMinutes,
      bookingEnabled: Boolean(parsed.data.bookingEnabled),
      queueEnabled: Boolean(parsed.data.queueEnabled),
      updatedAt: new Date(),
    })
    .where(eq(businesses.id, ctx.business.id));

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "business.updated",
    entity: "business",
    entityId: ctx.business.id,
  });

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard");
  revalidatePath(`/b/${slug}`);
  return { ok: true, message: "saved" };
}

export async function inviteTeamMemberAction(_prev: SettingsResult, formData: FormData): Promise<SettingsResult> {
  const ctx = await requireOwner("/dashboard/settings");
  const parsed = z
    .object({
      email: z.string().trim().toLowerCase().email().max(180),
      role: z.enum(["manager", "staff"]),
    })
    .safeParse({ email: formData.get("email"), role: formData.get("role") ?? "staff" });
  if (!parsed.success) return { error: "invalid" };

  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.data.email}`)
    .limit(1);

  // Team members must have their own NOBTY account; we never create passwords.
  if (!user) return { error: "noUser" };

  const [existing] = await db
    .select({ id: businessMembers.id })
    .from(businessMembers)
    .where(and(eq(businessMembers.businessId, ctx.business.id), eq(businessMembers.userId, user.id)))
    .limit(1);
  if (existing) return { error: "exists" };

  await db.insert(businessMembers).values({
    businessId: ctx.business.id,
    userId: user.id,
    role: parsed.data.role,
  });
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "member.added",
    entity: "business_member",
    meta: { email: parsed.data.email, role: parsed.data.role },
  });
  revalidatePath("/dashboard/settings");
  return { ok: true, message: "invited" };
}

export async function updateMemberRoleAction(formData: FormData): Promise<void> {
  const ctx = await requireOwner("/dashboard/settings");
  const memberId = String(formData.get("memberId") ?? "");
  const role = String(formData.get("role") ?? "");
  if (!z.string().uuid().safeParse(memberId).success) return;
  if (!["manager", "staff"].includes(role)) return;
  await db
    .update(businessMembers)
    .set({ role })
    .where(and(eq(businessMembers.id, memberId), eq(businessMembers.businessId, ctx.business.id)));
  revalidatePath("/dashboard/settings");
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const ctx = await requireOwner("/dashboard/settings");
  const memberId = String(formData.get("memberId") ?? "");
  if (!z.string().uuid().safeParse(memberId).success) return;

  const [member] = await db
    .select({ id: businessMembers.id, role: businessMembers.role, userId: businessMembers.userId })
    .from(businessMembers)
    .where(and(eq(businessMembers.id, memberId), eq(businessMembers.businessId, ctx.business.id)))
    .limit(1);
  // The last owner cannot be removed — a business must always have an owner.
  if (!member || member.role === "owner" || member.userId === ctx.user.id) return;

  await db.delete(businessMembers).where(eq(businessMembers.id, memberId));
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "member.removed",
    entity: "business_member",
    entityId: memberId,
  });
  revalidatePath("/dashboard/settings");
}
