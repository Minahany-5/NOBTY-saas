import { NextResponse } from "next/server";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { appointments, businesses, customers, notifications, services } from "@/db/schema";
import { env, link, notificationSchedulerEnabled } from "@/lib/env";
import { safeEqual } from "@/lib/security";
import { deliverPending, queueNotification, reminderMessage } from "@/lib/notify";
import { cleanupExpiredSessions } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Bearer-protected scheduler endpoint. Called by Vercel Cron (daily on Hobby)
 * and by an external cron every 5–10 minutes for timely reminders.
 */
async function run(request: Request) {
  const secret = env("CRON_SECRET");
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : "";
  if (!safeEqual(token, secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const drained = await deliverPending(50);

  // Reminders for confirmed appointments in the next 24 hours.
  const from = new Date();
  const to = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const due = await db
    .select({
      id: appointments.id,
      startsAt: appointments.startsAt,
      customerId: appointments.customerId,
      customerName: customers.name,
      customerEmail: customers.email,
      customerPhone: customers.phone,
      serviceName: services.name,
      businessId: businesses.id,
      businessName: businesses.name,
      timezone: businesses.timezone,
      currency: businesses.currency,
      locale: businesses.locale,
      manageToken: appointments.manageToken,
    })
    .from(appointments)
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .where(
      and(
        eq(appointments.status, "confirmed"),
        gte(appointments.startsAt, from),
        lte(appointments.startsAt, to),
        eq(businesses.isActive, true),
      ),
    )
    .limit(100);

  let queued = 0;
  if (due.length > 0) {
    const existing = await db
      .select({ dedupeKey: notifications.dedupeKey })
      .from(notifications)
      .where(
        and(
          eq(notifications.template, "booking_reminder"),
          inArray(
            notifications.appointmentId,
            due.map((row) => row.id),
          ),
        ),
      );
    const reminded = new Set(existing.map((row) => row.dedupeKey));

    for (const row of due) {
      const dedupeKey = `reminder:${row.id}`;
      if (reminded.has(dedupeKey)) continue;
      const message = reminderMessage({
        business: { name: row.businessName, timezone: row.timezone, currency: row.currency },
        customerName: row.customerName,
        serviceName: row.serviceName ?? "Appointment",
        startsAt: row.startsAt,
        manageUrl: link(`/booking/${row.manageToken}`),
        locale: row.locale === "ar" ? "ar" : "en",
      });

      if (row.customerEmail) {
        await queueNotification({
          businessId: row.businessId,
          customerId: row.customerId,
          appointmentId: row.id,
          channel: "email",
          template: "booking_reminder",
          to: row.customerEmail,
          subject: message.subject,
          body: message.body,
          dedupeKey: `${dedupeKey}:email`,
        });
      }
      await queueNotification({
        businessId: row.businessId,
        customerId: row.customerId,
        appointmentId: row.id,
        channel: "whatsapp",
        template: "booking_reminder",
        to: row.customerPhone,
        subject: null,
        body: message.body,
        dedupeKey: `${dedupeKey}:whatsapp`,
      });
      queued += 1;
    }
  }

  const delivered = queued > 0 ? await deliverPending(50) : { processed: 0, sent: 0, failed: 0, skipped: 0 };
  await cleanupExpiredSessions().catch(() => undefined);
  await db.execute(sql`select 1`).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    scheduler: notificationSchedulerEnabled(),
    remindersQueued: queued,
    drain: drained,
    reminderDrain: delivered,
    time: new Date().toISOString(),
  });
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
