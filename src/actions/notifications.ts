"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { deliverPending } from "@/lib/notify";

export async function retryNotificationAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/notifications");
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;

  await db
    .update(notifications)
    .set({ status: "queued", attempts: 0, nextAttemptAt: new Date(), lastError: null })
    .where(and(eq(notifications.id, id), eq(notifications.businessId, ctx.business.id)));

  after(async () => {
    await deliverPending(10).catch(() => undefined);
  });
  revalidatePath("/dashboard/notifications");
}

export async function retryAllFailedAction(): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/notifications");
  await db
    .update(notifications)
    .set({ status: "queued", attempts: 0, nextAttemptAt: new Date(), lastError: null })
    .where(
      and(
        eq(notifications.businessId, ctx.business.id),
        inArray(notifications.status, ["failed", "skipped"]),
      ),
    );
  after(async () => {
    await deliverPending(25).catch(() => undefined);
  });
  revalidatePath("/dashboard/notifications");
}
