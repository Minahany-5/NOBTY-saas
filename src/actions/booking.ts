"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  appointments,
  branches,
  businessMembers,
  businesses,
  customers,
  queueEntries,
  services,
  staff,
  subscriptionPlans,
  subscriptions,
} from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { canTakeTicket } from "@/lib/branch-hours-core";
import { subscriptionState } from "@/lib/subscription-core";
import { env } from "@/lib/env";
import {
  BookingConflict,
  BookingValidation,
  cancelAppointment,
  completeAppointment,
  createAppointment,
  upsertCustomer,
} from "@/lib/booking";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import {
  bookingConfirmedMessage,
  deliverPending,
  manageUrl,
  notifyBookingConfirmed,
  queueNotification,
} from "@/lib/notify";
import { link } from "@/lib/env";
import { logAudit, trackEvent } from "@/lib/audit";
import { getSessionUser } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { estimateQueueWait } from "@/lib/queue-estimate";
import { newToken, slugify } from "@/lib/security";
import type { Locale } from "@/lib/i18n";

export type ActionState = {
  ok?: boolean;
  error?: string;
  message?: string;
  manageToken?: string;
  appointmentId?: string;
  slot?: string;
};

const fail = (error: string): ActionState => ({ error });

async function sendConfirmation(opts: {
  business: { id: string; name: string; timezone: string; currency: string };
  locale: Locale;
  customerId: string;
  customerName: string;
  email: string | null;
  phone: string;
  appointmentId: string;
  manageToken: string;
  serviceName: string;
  staffName: string | null;
  startsAt: Date;
}) {
  const message = bookingConfirmedMessage({
    business: opts.business,
    customerName: opts.customerName,
    serviceName: opts.serviceName,
    staffName: opts.staffName,
    startsAt: opts.startsAt,
    manageUrl: manageUrl(opts.manageToken),
    locale: opts.locale,
  });
  await notifyBookingConfirmed({
    businessId: opts.business.id,
    customerId: opts.customerId,
    appointmentId: opts.appointmentId,
    email: opts.email,
    phone: opts.phone,
    subject: message.subject,
    body: message.body,
  });
  // Delivery happens after the response flushes — users never wait on Resend/Meta.
  after(async () => {
    await deliverPending(10).catch(() => undefined);
  });
}

/* -------------------------------------------------------------------------- */
/* Dashboard                                                                  */
/* -------------------------------------------------------------------------- */

export async function createAppointmentAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireAuthContext("/dashboard/appointments");
  const parsed = z
    .object({
      serviceId: z.string().uuid(),
      staffId: z.string().uuid().optional().or(z.literal("")),
      branchId: z.string().uuid().optional().or(z.literal("")),
      startIso: z.string().min(10),
      customerId: z.string().uuid().optional().or(z.literal("")),
      name: z.string().trim().min(2).max(120).optional().or(z.literal("")),
      phone: z.string().trim().min(6).max(30).optional().or(z.literal("")),
      email: z.string().trim().email().optional().or(z.literal("")),
      notes: z.string().trim().max(600).optional().or(z.literal("")),
    })
    .safeParse({
      serviceId: formData.get("serviceId"),
      staffId: formData.get("staffId") ?? "",
      branchId: formData.get("branchId") ?? "",
      startIso: formData.get("startIso"),
      customerId: formData.get("customerId") ?? "",
      name: formData.get("name") ?? "",
      phone: formData.get("phone") ?? "",
      email: formData.get("email") ?? "",
      notes: formData.get("notes") ?? "",
    });
  if (!parsed.success) return fail("invalid");

  try {
    const created = await createAppointment({
      business: ctx.business,
      branchId: parsed.data.branchId || null,
      serviceId: parsed.data.serviceId,
      staffId: parsed.data.staffId || null,
      startIso: parsed.data.startIso,
      customer: {
        id: parsed.data.customerId || null,
        name: parsed.data.name || undefined,
        phone: parsed.data.phone || undefined,
        email: parsed.data.email || null,
        notes: parsed.data.notes || null,
      },
      source: "dashboard",
      createdBy: ctx.user.id,
      status: "confirmed",
      notes: parsed.data.notes || null,
    });

    const [customerRow] = await db
      .select({ email: customers.email, phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, created.customerId))
      .limit(1);

    if (customerRow) {
      await sendConfirmation({
        business: ctx.business,
        locale: await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en"),
        customerId: created.customerId,
        customerName: created.customerName,
        email: customerRow.email,
        phone: customerRow.phone,
        appointmentId: created.id,
        manageToken: created.manageToken,
        serviceName: created.serviceName,
        staffName: created.staffName,
        startsAt: created.startsAt,
      });
    }

    await logAudit({
      businessId: ctx.business.id,
      actorUserId: ctx.user.id,
      action: "appointment.created",
      entity: "appointment",
      entityId: created.id,
    });
    await trackEvent({ businessId: ctx.business.id, name: "appointment_created", props: { source: "dashboard" } });

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/appointments");
    return { ok: true, appointmentId: created.id, manageToken: created.manageToken };
  } catch (error) {
    if (error instanceof BookingConflict) return fail("conflict");
    if (error instanceof BookingValidation) return fail("invalid");
    console.error("[booking] create failed:", error instanceof Error ? error.message : error);
    return fail("invalid");
  }
}

export async function cancelAppointmentAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/appointments");
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;

  const [row] = await db
    .select()
    .from(appointments)
    .where(and(eq(appointments.id, id), eq(appointments.businessId, ctx.business.id)))
    .limit(1);
  if (!row) return;

  await cancelAppointment(ctx.business.id, id, "Cancelled by staff");
  const [customer] = await db
    .select({ email: customers.email, phone: customers.phone })
    .from(customers)
    .where(eq(customers.id, row.customerId))
    .limit(1);
  if (customer) {
    const locale = await resolveLocale();
    await queueNotification({
      businessId: ctx.business.id,
      customerId: row.customerId,
      appointmentId: row.id,
      channel: "whatsapp",
      template: "booking_cancelled",
      to: customer.phone,
      subject: null,
      body:
        locale === "ar"
          ? `تم إلغاء موعدك في ${ctx.business.name}. يمكنك الحجز من جديد عبر ${link(`/b/${ctx.business.slug}`)}`
          : `Your appointment at ${ctx.business.name} was cancelled. Rebook any time: ${link(`/b/${ctx.business.slug}`)}`,
      dedupeKey: `cancel:${row.id}`,
    }).catch(() => undefined);
  }
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "appointment.cancelled",
    entity: "appointment",
    entityId: id,
  });
  revalidatePath("/dashboard/appointments");
  revalidatePath("/dashboard");
}

export async function completeAppointmentAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/appointments");
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;
  await completeAppointment(ctx.business, id);
  await logAudit({
    businessId: ctx.business.id,
    actorUserId: ctx.user.id,
    action: "appointment.completed",
    entity: "appointment",
    entityId: id,
  });
  revalidatePath("/dashboard/appointments");
  revalidatePath("/dashboard");
}

export async function markNoShowAction(formData: FormData): Promise<void> {
  const ctx = await requireAuthContext("/dashboard/appointments");
  const id = String(formData.get("id") ?? "");
  if (!z.string().uuid().safeParse(id).success) return;
  await db
    .update(appointments)
    .set({ status: "no_show", updatedAt: new Date() })
    .where(and(eq(appointments.id, id), eq(appointments.businessId, ctx.business.id)));
  revalidatePath("/dashboard/appointments");
}

/* -------------------------------------------------------------------------- */
/* Public booking                                                             */
/* -------------------------------------------------------------------------- */

const publicBookingSchema = z.object({
  slug: z.string().trim().min(1).max(80),
  serviceId: z.string().uuid(),
  staffId: z.string().uuid().optional().or(z.literal("")),
  branchId: z.string().uuid().optional().or(z.literal("")),
  startIso: z.string().min(10),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  email: z.string().trim().email().optional().or(z.literal("")),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
  locale: z.enum(["en", "ar"]).optional(),
});

export async function createPublicBookingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const limit = rateLimit(await clientKey("public-booking"), 6, 120);
  if (!limit.ok) return fail("rate");

  const parsed = publicBookingSchema.safeParse({
    slug: formData.get("slug"),
    serviceId: formData.get("serviceId"),
    staffId: formData.get("staffId") ?? "",
    branchId: formData.get("branchId") ?? "",
    startIso: formData.get("startIso"),
    name: formData.get("name"),
    phone: formData.get("phone"),
    email: formData.get("email") ?? "",
    notes: formData.get("notes") ?? "",
    locale: formData.get("locale") ?? undefined,
  });
  if (!parsed.success) return fail("invalid");

  const [business] = await db
    .select()
    .from(businesses)
    .where(
      and(eq(businesses.slug, parsed.data.slug), eq(businesses.isActive, true), eq(businesses.bookingEnabled, true)),
    )
    .limit(1);
  if (!business) return fail("invalid");

  try {
    const created = await createAppointment({
      business,
      branchId: parsed.data.branchId || null,
      serviceId: parsed.data.serviceId,
      staffId: parsed.data.staffId || null,
      startIso: parsed.data.startIso,
      customer: {
        name: parsed.data.name,
        phone: parsed.data.phone,
        email: parsed.data.email || null,
        notes: parsed.data.notes || null,
      },
      source: "online",
      status: "confirmed",
      notes: parsed.data.notes || null,
    });

    await sendConfirmation({
      business,
      locale: parsed.data.locale ?? (business.locale === "ar" ? "ar" : "en"),
      customerId: created.customerId,
      customerName: created.customerName,
      email: parsed.data.email || null,
      phone: parsed.data.phone,
      appointmentId: created.id,
      manageToken: created.manageToken,
      serviceName: created.serviceName,
      staffName: created.staffName,
      startsAt: created.startsAt,
    });

    await trackEvent({ businessId: business.id, name: "public_booking_created", path: `/b/${business.slug}` });
    revalidatePath(`/b/${business.slug}`);
    return { ok: true, manageToken: created.manageToken, appointmentId: created.id };
  } catch (error) {
    if (error instanceof BookingConflict) return fail("slot");
    if (error instanceof BookingValidation) return fail("invalid");
    console.error("[booking] public create failed:", error instanceof Error ? error.message : error);
    return fail("invalid");
  }
}

async function appointmentByToken(token: string) {
  const [row] = await db
    .select({ appointment: appointments, business: businesses })
    .from(appointments)
    .innerJoin(businesses, eq(businesses.id, appointments.businessId))
    .where(eq(appointments.manageToken, token))
    .limit(1);
  return row ?? null;
}

export async function cancelPublicBookingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const token = String(formData.get("token") ?? "");
  if (!token) return fail("invalid");
  const row = await appointmentByToken(token);
  if (!row) return fail("invalid");
  if (row.appointment.status === "cancelled") return { ok: true };

  const windowMs = row.business.cancellationWindowMinutes * 60_000;
  if (row.appointment.startsAt.getTime() - windowMs < Date.now()) return fail("tooLate");
  if (["completed", "no_show"].includes(row.appointment.status)) return fail("tooLate");

  await cancelAppointment(row.business.id, row.appointment.id, "Cancelled by customer");
  const [customer] = await db
    .select({ phone: customers.phone })
    .from(customers)
    .where(eq(customers.id, row.appointment.customerId))
    .limit(1);
  if (customer) {
    await queueNotification({
      businessId: row.business.id,
      customerId: row.appointment.customerId,
      appointmentId: row.appointment.id,
      channel: "whatsapp",
      template: "booking_cancelled",
      to: customer.phone,
      subject: null,
      body: `Your appointment at ${row.business.name} was cancelled.`,
      dedupeKey: `public-cancel:${row.appointment.id}`,
    }).catch(() => undefined);
  }
  await trackEvent({ businessId: row.business.id, name: "public_booking_cancelled" });
  revalidatePath(`/booking/${token}`);
  return { ok: true };
}

export async function reschedulePublicBookingAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const token = String(formData.get("token") ?? "");
  const startIso = String(formData.get("startIso") ?? "");
  if (!token || !startIso) return fail("invalid");

  const row = await appointmentByToken(token);
  if (!row) return fail("invalid");
  if (["cancelled", "completed", "no_show"].includes(row.appointment.status)) return fail("invalid");

  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return fail("invalid");
  if (start.getTime() - row.business.cancellationWindowMinutes * 60_000 < Date.now()) return fail("tooLate");

  const [service] = row.appointment.serviceId
    ? await db.select().from(services).where(eq(services.id, row.appointment.serviceId)).limit(1)
    : [undefined];
  const duration = ((service?.durationMinutes ?? 30) + (service?.bufferMinutes ?? 0)) * 60_000;
  const end = new Date(start.getTime() + duration);
  const staffId = row.appointment.staffId;

  try {
    await db.transaction(async (tx) => {
      if (staffId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${row.business.id}:${staffId}`}))`);
        const conflicts = await tx
          .select({ id: appointments.id })
          .from(appointments)
          .where(
            and(
              eq(appointments.businessId, row.business.id),
              eq(appointments.staffId, staffId),
              eq(appointments.status, "confirmed"),
              ne(appointments.id, row.appointment.id),
              sql`${appointments.startsAt} < ${end.toISOString()}`,
              sql`${appointments.endsAt} > ${start.toISOString()}`,
            ),
          )
          .limit(1);
        if (conflicts.length > 0) throw new BookingConflict();
      }
      await tx
        .update(appointments)
        .set({ startsAt: start, endsAt: end, updatedAt: new Date() })
        .where(eq(appointments.id, row.appointment.id));
    });
  } catch (error) {
    if (error instanceof BookingConflict) return fail("slot");
    console.error("[booking] reschedule failed:", error instanceof Error ? error.message : error);
    return fail("invalid");
  }

  const [customer] = await db
    .select({ phone: customers.phone, name: customers.name })
    .from(customers)
    .where(eq(customers.id, row.appointment.customerId))
    .limit(1);

  if (customer) {
    const locale: Locale = row.business.locale === "ar" ? "ar" : "en";
    const message = bookingConfirmedMessage({
      business: row.business,
      customerName: customer.name,
      serviceName: service?.name ?? "Appointment",
      staffName: null,
      startsAt: start,
      manageUrl: manageUrl(token),
      locale,
    });
    await queueNotification({
      businessId: row.business.id,
      customerId: row.appointment.customerId,
      appointmentId: row.appointment.id,
      channel: "whatsapp",
      template: "booking_rescheduled",
      to: customer.phone,
      subject: null,
      body: message.body,
      dedupeKey: `reschedule:${row.appointment.id}:${start.toISOString()}`,
    }).catch(() => undefined);
  }

  revalidatePath(`/booking/${token}`);
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Onboarding                                                                 */
/* -------------------------------------------------------------------------- */

export async function createBusinessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getSessionUser();
  if (!user) return fail("invalid");

  const parsed = z
    .object({
      name: z.string().trim().min(2).max(120),
      category: z.string().trim().max(40).optional(),
      city: z.string().trim().max(80).optional(),
    })
    .safeParse({
      name: formData.get("name"),
      category: formData.get("category") ?? undefined,
      city: formData.get("city") ?? undefined,
    });
  if (!parsed.success) return fail("invalid");

  const existing = await db
    .select({ id: businessMembers.id })
    .from(businessMembers)
    .where(eq(businessMembers.userId, user.id))
    .limit(1);
  if (existing[0]) return fail("exists");

  const slug = `${slugify(parsed.data.name)}-${newToken(3).toLowerCase().slice(0, 4)}`;
  const [business] = await db
    .insert(businesses)
    .values({
      name: parsed.data.name,
      slug,
      category: parsed.data.category ?? "barbershop",
      city: parsed.data.city ?? null,
      email: user.email,
      timezone: "Africa/Cairo",
      currency: "EGP",
      locale: user.locale === "ar" ? "ar" : "en",
    })
    .returning({ id: businesses.id });

  await db.insert(businessMembers).values({ businessId: business.id, userId: user.id, role: "owner" });
  await db.insert(branches).values({ businessId: business.id, name: "Main branch", timezone: "Africa/Cairo" });

  const [free] = await db
    .select({ id: subscriptionPlans.id })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, "free"))
    .limit(1);
  if (free) {
    await db.insert(subscriptions).values({
      businessId: business.id,
      planId: free.id,
      status: "active",
      interval: "monthly",
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });
  }

  revalidatePath("/dashboard");
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Queue join (public)                                                        */
/* -------------------------------------------------------------------------- */

export async function joinQueueAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const limit = rateLimit(await clientKey("queue-join"), 4, 60);
  if (!limit.ok) return fail("rate");

  const parsed = z
    .object({
      slug: z.string().trim().min(1).max(80),
      name: z.string().trim().min(2).max(120),
      phone: z.string().trim().min(6).max(30),
      serviceId: z.string().uuid().optional().or(z.literal("")),
      staffId: z.string().uuid().optional().or(z.literal("")),
      branchId: z.string().uuid().optional().or(z.literal("")),
      locale: z.enum(["en", "ar"]).optional(),
    })
    .safeParse({
      slug: formData.get("slug"),
      name: formData.get("name"),
      phone: formData.get("phone"),
      serviceId: formData.get("serviceId") ?? "",
      staffId: formData.get("staffId") ?? "",
      branchId: formData.get("branchId") ?? "",
      locale: formData.get("locale") ?? undefined,
    });
  if (!parsed.success) return fail("invalid");

  const [business] = await db
    .select()
    .from(businesses)
    .where(and(eq(businesses.slug, parsed.data.slug), eq(businesses.isActive, true), eq(businesses.queueEnabled, true)))
    .limit(1);
  if (!business) return fail("invalid");

  // Expiry policy: an unpaid business stops taking *new* business, and nothing else.
  // Existing appointments, tickets and reports are untouched. Opt-in via env so the
  // live deployment keeps working until someone decides to switch it on.
  if (env("SUBSCRIPTION_ENFORCEMENT") === "on") {
    const [subscription] = await db
      .select({ status: subscriptions.status, currentPeriodEnd: subscriptions.currentPeriodEnd })
      .from(subscriptions)
      .where(and(eq(subscriptions.businessId, business.id), ne(subscriptions.status, "cancelled")))
      .orderBy(desc(subscriptions.currentPeriodEnd))
      .limit(1);
    if (!subscriptionState(subscription ?? null, new Date()).allowsNewBusiness) return fail("subscription");
  }

  // A ticket has to carry a service so the amount can be priced and counted later.
  const [{ count: serviceCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(services)
    .where(and(eq(services.businessId, business.id), eq(services.isActive, true)));
  if (Number(serviceCount) > 0 && !parsed.data.serviceId) return fail("invalid");

  // Branch-scoped staff only see tickets from their own branch, so a QR ticket has
  // to land somewhere: the chosen person's branch, or the only branch there is.
  let branchId: string | null = null;
  if (parsed.data.branchId) {
    const [chosen] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, parsed.data.branchId), eq(branches.businessId, business.id)))
      .limit(1);
    branchId = chosen?.id ?? null;
  }
  if (!branchId && parsed.data.staffId) {
    const [member] = await db
      .select({ branchId: staff.branchId })
      .from(staff)
      .where(and(eq(staff.id, parsed.data.staffId), eq(staff.businessId, business.id)))
      .limit(1);
    branchId = member?.branchId ?? null;
  }
  if (!branchId) {
    const open = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.businessId, business.id), eq(branches.isActive, true)))
      .limit(2);
    if (open.length === 1) branchId = open[0].id;
    // More than one branch and no choice made: the ticket would be invisible to
    // every branch manager, so ask for the branch instead of losing the walk-in.
    else if (open.length > 1) return fail("invalid");
  }

  // How long the visit will take, needed by the opening-hours guard and by the
  // snapshot written onto the ticket.
  const [serviceSnapshot] = parsed.data.serviceId
    ? await db
        .select({ price: services.price, durationMinutes: services.durationMinutes })
        .from(services)
        .where(and(eq(services.id, parsed.data.serviceId), eq(services.businessId, business.id)))
        .limit(1)
    : [];
  const serviceMinutes = serviceSnapshot?.durationMinutes ?? 0;

  // Handing out a ticket after the branch stopped serving is a broken promise.
  if (branchId) {
    const [branch] = await db
      .select({
        openTime: branches.openTime,
        closeTime: branches.closeTime,
        workingDays: branches.workingDays,
        timezone: branches.timezone,
      })
      .from(branches)
      .where(eq(branches.id, branchId))
      .limit(1);
    if (branch) {
      const decision = canTakeTicket(
        { openTime: branch.openTime, closeTime: branch.closeTime, workingDays: branch.workingDays },
        new Date(),
        branch.timezone || business.timezone,
        serviceMinutes,
      );
      if (!decision.ok) return fail("closed");
    }
  }

  const customer = await upsertCustomer(business.id, { name: parsed.data.name, phone: parsed.data.phone });
  const token = newToken(18);

  // The same person joining twice (double tap, reload, returning tab) keeps the
  // ticket they already have instead of creating a duplicate that would later be
  // counted as two visits. The database enforces this too, for racing requests.
  const [existing] = await db
    .select({ token: queueEntries.token })
    .from(queueEntries)
    .where(
      and(
        eq(queueEntries.businessId, business.id),
        eq(queueEntries.customerId, customer.id),
        inArray(queueEntries.status, ["waiting", "called", "serving"]),
      ),
    )
    .limit(1);
  if (existing) return { ok: true, manageToken: existing.token };

  // Snapshot what this walk-in is worth and how long they take. The snapshot is
  // what later shows up in revenue, so editing a service never rewrites history.
  const requestedService = serviceSnapshot;

  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${business.id}:queue`}))`);
    const [maxRow] = await tx
      .select({ next: sql<number>`coalesce(max(${queueEntries.ticketNumber}), 0) + 1` })
      .from(queueEntries)
      .where(eq(queueEntries.businessId, business.id));
    const [waitingRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(queueEntries)
      .where(and(eq(queueEntries.businessId, business.id), eq(queueEntries.status, "waiting")));

    const ticketNumber = Number(maxRow?.next ?? 1);
    const ahead = Number(waitingRow?.count ?? 0);
    // Booked customers hold their chair at a fixed time, so the estimate has to
    // look at the calendar, not just at how many people are waiting.
    const estimate = await estimateQueueWait(tx, business.id, {
      staffId: parsed.data.staffId || null,
      serviceId: parsed.data.serviceId || null,
    }).catch(() => null);
    const [row] = await tx
      .insert(queueEntries)
      .values({
        businessId: business.id,
        branchId,
        customerId: customer.id,
        serviceId: parsed.data.serviceId || null,
        staffId: parsed.data.staffId || null,
        ticketNumber,
        token,
        status: "waiting",
        position: ahead + 1,
        estimatedWaitMinutes: estimate?.waitMinutes ?? ahead * 12,
        price: requestedService?.price ?? null,
        durationMinutes: requestedService?.durationMinutes ?? null,
      })
      .returning({ ticketNumber: queueEntries.ticketNumber });
    return row;
  });

  const locale = parsed.data.locale ?? (business.locale === "ar" ? "ar" : "en");
  await queueNotification({
    businessId: business.id,
    customerId: customer.id,
    channel: "whatsapp",
    template: "queue_joined",
    to: customer.phone,
    subject: null,
    body:
      locale === "ar"
        ? `أنت في طابور ${business.name}. رقمك ${created.ticketNumber}. تابع دورك: ${link(`/q/${token}`)}`
        : `You joined the queue at ${business.name}. Ticket ${created.ticketNumber}. Track it here: ${link(`/q/${token}`)}`,
    dedupeKey: `queue-join:${token}`,
  }).catch(() => undefined);

  await trackEvent({ businessId: business.id, name: "queue_joined" });
  revalidatePath("/dashboard/queue");
  return { ok: true, manageToken: token };
}
