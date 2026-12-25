"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { branches, services, staff, staffServices, businessMembers } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { parseMoney, parseWholeNumber } from "@/lib/number-input";
import { logAudit } from "@/lib/audit";

export type ActionResult = { ok?: boolean; error?: string; message?: string };

/**
 * Services are created by non-technical owners on a phone, often in Arabic. The
 * validation below therefore (a) accepts digits the way they are typed — `١٥٠`,
 * `150,50`, `30` — and (b) says *which* field is wrong instead of a generic
 * "check the values", which used to be indistinguishable from "nothing happened".
 */
export async function saveServiceAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await requireAuthContext("/dashboard/catalog");
  // Staff can read the catalogue but not change it: say so instead of redirecting
  // mid-dialog, which looked like the save button was broken.
  if (ctx.membership.role === "staff") return { error: "forbidden" };

  const idRaw = String(formData.get("id") ?? "").trim();
  const id = idRaw && z.string().uuid().safeParse(idRaw).success ? idRaw : "";
  if (idRaw && !id) return { error: "invalid" };

  const name = String(formData.get("name") ?? "").trim();
  const nameAr = String(formData.get("nameAr") ?? "").trim();
  if (name.length < 2) return { error: "name" };
  if (name.length > 120 || nameAr.length > 120) return { error: "length" };

  const durationMinutes = parseWholeNumber(formData.get("durationMinutes"), 5, 480);
  if (durationMinutes === null) return { error: "duration" };

  const bufferRaw = String(formData.get("bufferMinutes") ?? "0").trim();
  const bufferMinutes = bufferRaw === "" ? 0 : parseWholeNumber(bufferRaw, 0, 120);
  if (bufferMinutes === null) return { error: "buffer" };

  const price = parseMoney(formData.get("price"), 1_000_000);
  if (price === null) return { error: "price" };

  const category = String(formData.get("category") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  if (category.length > 60) return { error: "category" };
  if (description.length > 500) return { error: "description" };

  const values = {
    name,
    nameAr: nameAr || null,
    durationMinutes,
    bufferMinutes,
    price: price.toFixed(2),
    category: category || null,
    description: description || null,
  };

  if (id) {
    await db
      .update(services)
      .set(values)
      .where(and(eq(services.id, id), eq(services.businessId, ctx.business.id)));
  } else {
    await db.insert(services).values({ businessId: ctx.business.id, ...values });
  }

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: id ? "service.updated" : "service.created",
    entity: "service",
    entityId: id || undefined,
    meta: { name, price: values.price, durationMinutes },
  });
  revalidatePath("/dashboard/catalog");
  revalidatePath("/dashboard");
  revalidatePath(`/b/${ctx.business.slug}`);
  return { ok: true, message: "saved" };
}

export async function deleteServiceAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/catalog");
  if (ctx.membership.role === "staff") return;
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;
  // Soft delete: appointments keep pointing at the service row.
  await db
    .update(services)
    .set({ isActive: false })
    .where(and(eq(services.id, id), eq(services.businessId, ctx.business.id)));
  revalidatePath("/dashboard/catalog");
}

const staffSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  name: z.string().trim().min(2).max(120),
  title: z.string().trim().max(80).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  email: z.string().trim().email().optional().or(z.literal("")),
  branchId: z.string().uuid().optional().or(z.literal("")),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().or(z.literal("")),
  commissionPercent: z.coerce.number().min(0).max(100),
  serviceIds: z.array(z.string().uuid()).optional(),
});

export async function saveStaffAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await requireAuthContext("/dashboard/catalog");
  if (ctx.membership.role === "staff") return { error: "forbidden" };
  const parsed = staffSchema.safeParse({
    id: formData.get("id") ?? "",
    name: formData.get("name"),
    title: formData.get("title") ?? "",
    phone: formData.get("phone") ?? "",
    email: formData.get("email") ?? "",
    branchId: formData.get("branchId") ?? "",
    color: formData.get("color") ?? "",
    commissionPercent: (() => {
      const raw = String(formData.get("commissionPercent") ?? "").trim();
      return raw === "" ? 0 : parseMoney(raw, 100) ?? Number.NaN;
    })(),
    serviceIds: formData.getAll("serviceIds").filter((value): value is string => typeof value === "string"),
  });
  if (!parsed.success) return { error: "invalid" };

  if (parsed.data.branchId) {
    const [branch] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, parsed.data.branchId), eq(branches.businessId, ctx.business.id)))
      .limit(1);
    if (!branch) return { error: "invalid" };
  }

  const values = {
    name: parsed.data.name,
    title: parsed.data.title || null,
    phone: parsed.data.phone || null,
    email: parsed.data.email || null,
    branchId: parsed.data.branchId || null,
    color: parsed.data.color || "#0f766e",
    commissionPercent: parsed.data.commissionPercent.toFixed(2),
  };

  let staffId = parsed.data.id;
  if (staffId) {
    await db.update(staff).set(values).where(and(eq(staff.id, staffId), eq(staff.businessId, ctx.business.id)));
  } else {
    // Plan limit
    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(staff)
      .where(and(eq(staff.businessId, ctx.business.id), eq(staff.isActive, true)));
    const limit = ctx.plan?.maxStaff ?? 3;
    if (Number(countRow?.count ?? 0) >= limit) return { error: "limit" };
    const [inserted] = await db
      .insert(staff)
      .values({ businessId: ctx.business.id, ...values })
      .returning({ id: staff.id });
    staffId = inserted.id;
  }

  if (parsed.data.serviceIds) {
    await db.delete(staffServices).where(eq(staffServices.staffId, staffId));
    if (parsed.data.serviceIds.length > 0) {
      await db.insert(staffServices).values(
        parsed.data.serviceIds.map((serviceId) => ({ staffId: staffId as string, serviceId })),
      );
    }
  }

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: parsed.data.id ? "staff.updated" : "staff.created",
    entity: "staff",
    entityId: staffId,
  });
  revalidatePath("/dashboard/catalog");
  return { ok: true, message: "saved" };
}

export async function deleteStaffAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/catalog");
  if (ctx.membership.role === "staff") return;
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;
  await db
    .update(staff)
    .set({ isActive: false })
    .where(and(eq(staff.id, id), eq(staff.businessId, ctx.business.id)));
  await db.delete(businessMembers).where(and(eq(businessMembers.staffId, id), eq(businessMembers.businessId, ctx.business.id)));
  revalidatePath("/dashboard/catalog");
}

const branchSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  workingDays: z.array(z.coerce.number().int().min(0).max(6)).min(1),
  timezone: z.string().trim().min(3).max(60),
});

export async function saveBranchAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await requireAuthContext("/dashboard/branches");
  if (ctx.membership.role === "staff") return { error: "forbidden" };
  const parsed = branchSchema.safeParse({
    id: formData.get("id") ?? "",
    name: formData.get("name"),
    address: formData.get("address") ?? "",
    city: formData.get("city") ?? "",
    phone: formData.get("phone") ?? "",
    openTime: formData.get("openTime") ?? "10:00",
    closeTime: formData.get("closeTime") ?? "22:00",
    workingDays: formData.getAll("workingDays"),
    timezone: formData.get("timezone") ?? ctx.business.timezone,
  });
  if (!parsed.success) return { error: "invalid" };
  if (parsed.data.closeTime <= parsed.data.openTime) return { error: "hours" };

  const values = {
    name: parsed.data.name,
    address: parsed.data.address || null,
    city: parsed.data.city || null,
    phone: parsed.data.phone || null,
    openTime: parsed.data.openTime,
    closeTime: parsed.data.closeTime,
    workingDays: parsed.data.workingDays,
    timezone: parsed.data.timezone,
  };

  if (parsed.data.id) {
    await db.update(branches).set(values).where(and(eq(branches.id, parsed.data.id), eq(branches.businessId, ctx.business.id)));
  } else {
    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches)
      .where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true)));
    const limit = ctx.plan?.maxBranches ?? 1;
    if (Number(countRow?.count ?? 0) >= limit) return { error: "limit" };
    await db.insert(branches).values({ businessId: ctx.business.id, ...values });
  }

  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: parsed.data.id ? "branch.updated" : "branch.created",
    entity: "branch",
    entityId: parsed.data.id || undefined,
  });
  revalidatePath("/dashboard/branches");
  revalidatePath("/dashboard");
  return { ok: true, message: "saved" };
}

export async function deleteBranchAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/branches");
  if (ctx.membership.role === "staff") return;
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(branches)
    .where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true)));
  if (Number(countRow?.count ?? 0) <= 1) return; // never leave a business without a branch
  await db
    .update(branches)
    .set({ isActive: false })
    .where(and(eq(branches.id, id), eq(branches.businessId, ctx.business.id)));
  revalidatePath("/dashboard/branches");
}
