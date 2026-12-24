import "server-only";
import { and, eq, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { emailConfig, link, whatsappConfig } from "./env";
import { formatDate, formatTime } from "./format";
import type { Locale } from "./i18n";

export type NotificationChannel = "email" | "whatsapp" | "sms";
export type NotificationTemplate =
  | "booking_confirmed"
  | "booking_reminder"
  | "booking_cancelled"
  | "booking_rescheduled"
  | "queue_joined"
  | "queue_called"
  | "welcome"
  | "verify_email"
  | "password_reset";

export type QueueNotification = {
  businessId?: string | null;
  customerId?: string | null;
  appointmentId?: string | null;
  channel: NotificationChannel;
  template: NotificationTemplate;
  to: string;
  subject: string | null;
  body: string;
  dedupeKey?: string;
};

const BACKOFF_MINUTES = [1, 5, 30, 120, 240];
const MAX_ATTEMPTS = 5;

/** True only when an outbound email provider is wired up on this deployment. */
export function emailDeliveryEnabled(): boolean {
  const config = emailConfig();
  return Boolean(config.apiKey) || Boolean(config.smtp.host && config.smtp.pass);
}

function channelConfigured(channel: NotificationChannel): boolean {
  if (channel === "email") return emailDeliveryEnabled();
  if (channel === "whatsapp") {
    const config = whatsappConfig();
    return Boolean(config.token && config.phoneNumberId);
  }
  return false;
}

/**
 * Writes to the outbox instead of sending inline: a page render never blocks on
 * a third-party API, and every attempt is auditable and retryable.
 */
export async function queueNotification(input: QueueNotification): Promise<void> {
  const configured = channelConfigured(input.channel);
  try {
    await db.insert(notifications).values({
      businessId: input.businessId ?? null,
      customerId: input.customerId ?? null,
      appointmentId: input.appointmentId ?? null,
      channel: input.channel,
      template: input.template,
      toAddress: input.to,
      subject: input.subject,
      body: input.body,
      status: configured ? "queued" : "skipped",
      lastError: configured ? null : `${input.channel} is not configured`,
      dedupeKey: input.dedupeKey ?? null,
      sentAt: configured ? null : null,
    });
  } catch (error) {
    // A duplicate dedupe_key is expected (e.g. two tabs sending a reminder).
    const message = error instanceof Error ? error.message : "unknown";
    if (!message.includes("notifications_dedupe_key")) {
      console.error("[notify] could not queue notification:", message);
    }
  }
}

async function sendEmail(to: string, subject: string, body: string): Promise<void> {
  const config = emailConfig();
  if (!config.apiKey) {
    if (!config.smtp.host || !config.smtp.pass) {
      throw new Error("No email provider is configured (RESEND_API_KEY or SMTP_*)");
    }
    const { createTransport } = await import("nodemailer");
    const transport = createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    try {
      await transport.sendMail({
        from: config.from,
        to,
        subject,
        text: body,
        ...(config.replyTo ? { replyTo: config.replyTo } : {}),
      });
    } finally {
      transport.close();
    }
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: config.from,
      to: [to],
      subject,
      text: body,
      ...(config.replyTo ? { reply_to: config.replyTo } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Resend ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
}

async function sendWhatsapp(to: string, body: string): Promise<void> {
  const config = whatsappConfig();
  if (!config.token || !config.phoneNumberId) throw new Error("WhatsApp is not configured");
  const digits = to.replace(/[^\d]/g, "");
  const response = await fetch(
    `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: digits,
        type: "text",
        text: { preview_url: true, body: body.slice(0, 4000) },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    throw new Error(`WhatsApp ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
}

export type DeliveryResult = { processed: number; sent: number; failed: number; skipped: number };

/**
 * Drains the outbox. Rows are claimed with a conditional UPDATE, so two
 * instances (cron + in-process scheduler) never send the same message twice.
 */
export async function deliverPending(
  limit = 25,
  options: { channel?: NotificationChannel } = {},
): Promise<DeliveryResult> {
  const due = await db
    .select({ id: notifications.id, channel: notifications.channel })
    .from(notifications)
    .where(
      and(
        eq(notifications.status, "queued"),
        lte(notifications.nextAttemptAt, new Date()),
        options.channel ? eq(notifications.channel, options.channel) : undefined,
      ),
    )
    .orderBy(notifications.nextAttemptAt)
    .limit(limit);

  const result: DeliveryResult = { processed: 0, sent: 0, failed: 0, skipped: 0 };

  for (const candidate of due) {
    const claimed = await db
      .update(notifications)
      .set({ nextAttemptAt: new Date(Date.now() + 5 * 60_000) })
      .where(
        and(
          eq(notifications.id, candidate.id),
          eq(notifications.status, "queued"),
          lte(notifications.nextAttemptAt, new Date()),
        ),
      )
      .returning({
        id: notifications.id,
        channel: notifications.channel,
        to: notifications.toAddress,
        subject: notifications.subject,
        body: notifications.body,
        attempts: notifications.attempts,
      });
    const row = claimed[0];
    if (!row) continue;
    result.processed += 1;
    const attempt = row.attempts + 1;

    try {
      if (row.channel === "email") {
        await sendEmail(row.to, row.subject ?? "NOBTY", row.body);
      } else if (row.channel === "whatsapp") {
        await sendWhatsapp(row.to, row.body);
      } else {
        throw new Error(`Unsupported channel: ${row.channel}`);
      }
      await db
        .update(notifications)
        .set({ status: "sent", attempts: attempt, sentAt: new Date(), lastError: null })
        .where(eq(notifications.id, row.id));
      result.sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      const exhausted = attempt >= MAX_ATTEMPTS;
      const backoff = BACKOFF_MINUTES[Math.min(attempt - 1, BACKOFF_MINUTES.length - 1)];
      await db
        .update(notifications)
        .set({
          status: exhausted ? "failed" : "queued",
          attempts: attempt,
          lastError: message.slice(0, 500),
          nextAttemptAt: new Date(Date.now() + backoff * 60_000),
        })
        .where(eq(notifications.id, row.id));
      result.failed += 1;
    }
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Message composition                                                        */
/* -------------------------------------------------------------------------- */

type BusinessLine = { name: string; timezone: string; currency: string };

export function bookingConfirmedMessage(opts: {
  business: BusinessLine;
  customerName: string;
  serviceName: string;
  staffName: string | null;
  startsAt: Date;
  manageUrl: string;
  locale?: Locale;
}): { subject: string; body: string } {
  const locale = opts.locale ?? "en";
  const date = formatDate(opts.startsAt, opts.business.timezone, locale);
  const time = formatTime(opts.startsAt, opts.business.timezone, locale);
  if (locale === "ar") {
    return {
      subject: `تم تأكيد حجزك في ${opts.business.name}`,
      body: [
        `أهلًا ${opts.customerName}،`,
        "",
        `تم تأكيد موعدك: ${opts.serviceName}${opts.staffName ? ` مع ${opts.staffName}` : ""}.`,
        `التاريخ: ${date} — ${time}`,
        `المكان: ${opts.business.name}`,
        "",
        `لتغيير الموعد أو إلغائه: ${opts.manageUrl}`,
        "",
        "يرجى الحضور قبل الموعد بخمس دقائق.",
      ].join("\n"),
    };
  }
  return {
    subject: `Your booking at ${opts.business.name} is confirmed`,
    body: [
      `Hi ${opts.customerName},`,
      "",
      `Your appointment is confirmed: ${opts.serviceName}${opts.staffName ? ` with ${opts.staffName}` : ""}.`,
      `When: ${date} at ${time}`,
      `Where: ${opts.business.name}`,
      "",
      `Reschedule or cancel: ${opts.manageUrl}`,
      "",
      "Please arrive five minutes early.",
    ].join("\n"),
  };
}

export function reminderMessage(opts: {
  business: BusinessLine;
  customerName: string;
  serviceName: string;
  startsAt: Date;
  manageUrl: string;
  locale?: Locale;
}): { subject: string; body: string } {
  const locale = opts.locale ?? "en";
  const date = formatDate(opts.startsAt, opts.business.timezone, locale);
  const time = formatTime(opts.startsAt, opts.business.timezone, locale);
  if (locale === "ar") {
    return {
      subject: `تذكير بموعدك غدًا في ${opts.business.name}`,
      body: `تذكير: ${opts.serviceName} غدًا ${date} الساعة ${time} في ${opts.business.name}.\n\n${
        opts.manageUrl ? `تغيير الموعد: ${opts.manageUrl}` : ""
      }`,
    };
  }
  return {
    subject: `Reminder: your appointment at ${opts.business.name}`,
    body: `Reminder: ${opts.serviceName} on ${date} at ${time} at ${opts.business.name}.\n\n${
      opts.manageUrl ? `Manage booking: ${opts.manageUrl}` : ""
    }`,
  };
}

export function queueCalledMessage(opts: {
  businessName: string;
  ticketNumber: number;
  locale?: Locale;
}): { subject: string; body: string } {
  if ((opts.locale ?? "en") === "ar") {
    return {
      subject: `دورك الآن — ${opts.businessName}`,
      body: `رقمك ${opts.ticketNumber}. حان دورك في ${opts.businessName}. يرجى التوجه إلى الاستقبال.`,
    };
  }
  return {
    subject: `It's your turn — ${opts.businessName}`,
    body: `Ticket ${opts.ticketNumber}. You're up at ${opts.businessName} — please head to the desk.`,
  };
}

export function manageUrl(token: string): string {
  return link(`/booking/${token}`);
}

/** Used by queue join / booking flows so one call queues the right channels. */
export async function notifyBookingConfirmed(opts: {
  businessId: string;
  customerId: string;
  appointmentId: string;
  email: string | null;
  phone: string;
  subject: string;
  body: string;
}): Promise<void> {
  const jobs: Promise<void>[] = [];
  if (opts.email) {
    jobs.push(
      queueNotification({
        businessId: opts.businessId,
        customerId: opts.customerId,
        appointmentId: opts.appointmentId,
        channel: "email",
        template: "booking_confirmed",
        to: opts.email,
        subject: opts.subject,
        body: opts.body,
        dedupeKey: `booking:${opts.appointmentId}:email`,
      }),
    );
  }
  jobs.push(
    queueNotification({
      businessId: opts.businessId,
      customerId: opts.customerId,
      appointmentId: opts.appointmentId,
      channel: "whatsapp",
      template: "booking_confirmed",
      to: opts.phone,
      subject: null,
      body: opts.body,
      dedupeKey: `booking:${opts.appointmentId}:whatsapp`,
    }),
  );
  await Promise.all(jobs);
}

export async function outboxStats(businessId: string) {
  const rows = await db
    .select({ status: notifications.status, count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(eq(notifications.businessId, businessId))
    .groupBy(notifications.status);
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.count)])) as Record<string, number>;
}
