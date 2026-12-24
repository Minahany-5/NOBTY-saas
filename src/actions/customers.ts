"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { customers } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { logAudit } from "@/lib/audit";
import { upsertCustomer } from "@/lib/booking";

export type CustomerResult = { ok?: boolean; error?: string; id?: string };

export async function saveCustomerAction(_prev: CustomerResult, formData: FormData): Promise<CustomerResult> {
  const ctx = await requireAuthContext("/dashboard/customers");
  const parsed = z
    .object({
      id: z.string().uuid().optional().or(z.literal("")),
      name: z.string().trim().min(2).max(120),
      phone: z.string().trim().min(6).max(30),
      email: z.string().trim().email().optional().or(z.literal("")),
      notes: z.string().trim().max(1000).optional().or(z.literal("")),
    })
    .safeParse({
      id: formData.get("id") ?? "",
      name: formData.get("name"),
      phone: formData.get("phone"),
      email: formData.get("email") ?? "",
      notes: formData.get("notes") ?? "",
    });
  if (!parsed.success) return { error: "invalid" };

  try {
    if (parsed.data.id) {
      await db
        .update(customers)
        .set({
          name: parsed.data.name,
          email: parsed.data.email || null,
          notes: parsed.data.notes || null,
        })
        .where(and(eq(customers.id, parsed.data.id), eq(customers.businessId, ctx.business.id)));
      revalidatePath("/dashboard/customers");
      revalidatePath(`/dashboard/customers/${parsed.data.id}`);
      return { ok: true, id: parsed.data.id };
    }

    const created = await upsertCustomer(ctx.business.id, {
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email || null,
      notes: parsed.data.notes || null,
    });

    await logAudit({
      businessId: ctx.business.id,
      actorUserId: ctx.user.id,
      action: "customer.created",
      entity: "customer",
      entityId: created.id,
    });
    revalidatePath("/dashboard/customers");
    return { ok: true, id: created.id };
  } catch {
    return { error: "duplicate" };
  }
}

export async function addLoyaltyPointsAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/customers");
  const id = String(formData.get("id") ?? "");
  const delta = Number(formData.get("points") ?? 0);
  if (!z.string().uuid().safeParse(id).success) return;
  if (!Number.isFinite(delta) || delta === 0) return;
  await db
    .update(customers)
    .set({ loyaltyPoints: sql`greatest(0, ${customers.loyaltyPoints} + ${Math.round(delta)})` })
    .where(and(eq(customers.id, id), eq(customers.businessId, ctx.business.id)));
  revalidatePath("/dashboard/customers");
  revalidatePath(`/dashboard/customers/${id}`);
}
