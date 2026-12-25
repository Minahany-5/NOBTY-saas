import "server-only";
import { and, eq, gt, gte, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  appointments,
  branches,
  customers,
  servicePayments,
  services,
  staff,
  staffServices,
  type Business,
} from "@/db/schema";
import { newToken } from "./security";
import {
  addDaysKey,
  isValidDateKey,
  minutesToTime,
  timeToMinutes,
  weekday,
  zonedToUtc,
} from "./time";

export class BookingConflict extends Error {
  constructor() {
    super("The requested slot is no longer available");
    this.name = "BookingConflict";
  }
}

export class BookingValidation extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingValidation";
  }
}

export type Slot = { start: string; end: string; staffIds: string[] };

export type AvailabilityInput = {
  business: Business;
  branchId?: string | null;
  serviceId: string;
  staffId?: string | null;
  date: string;
  now?: Date;
  /** Staff member scope from the membership row. */
  scopeStaffId?: string | null;
  scopeBranchId?: string | null;
};

export type AvailabilityResult = {
  slots: Slot[];
  branch: { id: string; name: string; openTime: string; closeTime: string } | null;
  closed: boolean;
};

/**
 * Slot availability.
 *
 * An appointment occupies `[startsAt, endsAt)` where `endsAt` already includes
 * the service buffer, so the overlap test below is the complete conflict test.
 */
export async function getAvailability(input: AvailabilityInput): Promise<AvailabilityResult> {
  if (!isValidDateKey(input.date)) throw new BookingValidation("Invalid date");

  const business = input.business;
  const now = input.now ?? new Date();
  const tz = business.timezone;

  const branchRows = await db
    .select()
    .from(branches)
    .where(
      and(
        eq(branches.businessId, business.id),
        eq(branches.isActive, true),
        input.branchId ? eq(branches.id, input.branchId) : sql`true`,
        input.scopeBranchId ? eq(branches.id, input.scopeBranchId) : sql`true`,
      ),
    );
  const branch = branchRows[0] ?? null;
  if (!branch) return { slots: [], branch: null, closed: false };

  const dayStart = zonedToUtc(input.date, 0, tz);
  if (!branch.workingDays.includes(weekday(dayStart, tz))) {
    return { slots: [], branch, closed: true };
  }

  const serviceRows = await db
    .select()
    .from(services)
    .where(and(eq(services.id, input.serviceId), eq(services.businessId, business.id), eq(services.isActive, true)))
    .limit(1);
  const service = serviceRows[0];
  if (!service) return { slots: [], branch, closed: false };

  const staffRows = await db
    .select({ id: staff.id, branchId: staff.branchId })
    .from(staff)
    .innerJoin(staffServices, eq(staffServices.staffId, staff.id))
    .where(
      and(
        eq(staff.businessId, business.id),
        eq(staff.isActive, true),
        eq(staffServices.serviceId, service.id),
        input.staffId ? eq(staff.id, input.staffId) : sql`true`,
        input.scopeStaffId ? eq(staff.id, input.scopeStaffId) : sql`true`,
      ),
    );

  const candidates = staffRows.filter((s) => !s.branchId || s.branchId === branch.id);
  if (candidates.length === 0) return { slots: [], branch, closed: false };

  const dayEnd = zonedToUtc(addDaysKey(input.date, 1), 0, tz);
  const booked = await db
    .select({ staffId: appointments.staffId, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
    .from(appointments)
    .where(
      and(
        eq(appointments.businessId, business.id),
        inArray(
          appointments.staffId,
          candidates.map((s) => s.id),
        ),
        inArray(appointments.status, ["pending", "confirmed"]),
        gte(appointments.startsAt, dayStart),
        lt(appointments.startsAt, dayEnd),
      ),
    );

  const open = timeToMinutes(branch.openTime);
  const close = timeToMinutes(branch.closeTime);
  const duration = service.durationMinutes + service.bufferMinutes;
  const step = Math.max(5, business.slotIntervalMinutes);
  const earliest = now.getTime() + 15 * 60_000;

  const slots: Slot[] = [];
  for (let minutes = open; minutes + duration <= close; minutes += step) {
    const start = zonedToUtc(input.date, minutes, tz);
    const end = new Date(start.getTime() + duration * 60_000);
    if (start.getTime() < earliest) continue;

    const free = candidates
      .filter((candidate) =>
        booked.every((appointment) => {
          if (appointment.staffId !== candidate.id) return true;
          return appointment.endsAt.getTime() <= start.getTime() || appointment.startsAt.getTime() >= end.getTime();
        }),
      )
      .map((candidate) => candidate.id);

    if (free.length > 0) {
      slots.push({ start: start.toISOString(), end: end.toISOString(), staffIds: free });
    }
  }

  return { slots, branch, closed: false };
}

export type CreateAppointmentInput = {
  business: Business;
  branchId: string | null;
  serviceId: string;
  staffId: string | null;
  startIso: string;
  customer: { id?: string | null; name?: string; phone?: string; email?: string | null; notes?: string | null };
  source?: "online" | "dashboard" | "walkin";
  createdBy?: string | null;
  status?: "pending" | "confirmed";
  notes?: string | null;
};

export type CreatedAppointment = {
  id: string;
  manageToken: string;
  startsAt: Date;
  endsAt: Date;
  staffId: string | null;
  serviceName: string;
  staffName: string | null;
  customerId: string;
  customerName: string;
};

function normalisePhone(phone: string, countryCode = "20"): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("0")) return `+${countryCode}${digits.slice(1)}`;
  return digits.length > 10 ? `+${digits}` : `+${countryCode}${digits}`;
}

export async function upsertCustomer(
  businessId: string,
  data: { id?: string | null; name?: string; phone?: string; email?: string | null; notes?: string | null },
): Promise<{ id: string; name: string; phone: string; email: string | null }> {
  if (data.id) {
    const existing = await db
      .select({ id: customers.id, name: customers.name, phone: customers.phone, email: customers.email })
      .from(customers)
      .where(and(eq(customers.id, data.id), eq(customers.businessId, businessId)))
      .limit(1);
    if (existing[0]) return existing[0];
  }
  const phone = normalisePhone((data.phone ?? "").trim());
  if (!/^\+\d{8,15}$/.test(phone)) throw new BookingValidation("Enter a valid phone number");
  const name = (data.name ?? "").trim();
  if (name.length < 2) throw new BookingValidation("Enter the customer name");

  const found = await db
    .select({ id: customers.id, name: customers.name, phone: customers.phone, email: customers.email })
    .from(customers)
    .where(and(eq(customers.businessId, businessId), eq(customers.phone, phone)))
    .limit(1);

  if (found[0]) {
    if (data.email && data.email !== found[0].email) {
      await db.update(customers).set({ email: data.email }).where(eq(customers.id, found[0].id));
      return { ...found[0], email: data.email };
    }
    return found[0];
  }

  const inserted = await db
    .insert(customers)
    .values({
      businessId,
      name,
      phone,
      email: data.email || null,
      notes: data.notes || null,
      lastVisitAt: new Date(),
    })
    .returning({ id: customers.id, name: customers.name, phone: customers.phone, email: customers.email });
  return inserted[0];
}

export async function createAppointment(input: CreateAppointmentInput): Promise<CreatedAppointment> {
  const start = new Date(input.startIso);
  if (Number.isNaN(start.getTime()) || start.getTime() < Date.now() - 60_000) {
    throw new BookingValidation("Start time must be in the future");
  }

  const [service] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, input.serviceId), eq(services.businessId, input.business.id), eq(services.isActive, true)))
    .limit(1);
  if (!service) throw new BookingValidation("Unknown service");

  const staffId = input.staffId;
  if (staffId) {
    const [member] = await db
      .select({ id: staff.id })
      .from(staff)
      .innerJoin(staffServices, eq(staffServices.staffId, staff.id))
      .where(
        and(
          eq(staff.id, staffId),
          eq(staff.businessId, input.business.id),
          eq(staff.isActive, true),
          eq(staffServices.serviceId, service.id),
        ),
      )
      .limit(1);
    if (!member) throw new BookingValidation("That staff member cannot perform this service");
  }

  const end = new Date(start.getTime() + (service.durationMinutes + service.bufferMinutes) * 60_000);
  const customer = await upsertCustomer(input.business.id, input.customer);
  const manageToken = newToken(24);
  const lockKey = `${input.business.id}:${staffId ?? "any"}`;

  const created = await db.transaction(async (tx) => {
    // Serialise concurrent writers for this business/staff pair. Without this a
    // read-then-insert race can slip two bookings into the same slot.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);

    let assignedStaff = staffId;
    const conflicts = await tx
      .select({ staffId: appointments.staffId })
      .from(appointments)
      .where(
        and(
          eq(appointments.businessId, input.business.id),
          eq(appointments.status, "confirmed"),
          lt(appointments.startsAt, end),
          gt(appointments.endsAt, start),
          assignedStaff ? eq(appointments.staffId, assignedStaff) : sql`true`,
        ),
      );

    if (assignedStaff && conflicts.length > 0) throw new BookingConflict();

    if (!assignedStaff) {
      const busy = new Set(conflicts.map((c) => c.staffId));
      const candidates = await tx
        .select({ id: staff.id })
        .from(staff)
        .innerJoin(staffServices, eq(staffServices.staffId, staff.id))
        .where(
          and(
            eq(staff.businessId, input.business.id),
            eq(staff.isActive, true),
            eq(staffServices.serviceId, service.id),
            input.branchId ? sql`(${staff.branchId} is null or ${staff.branchId} = ${input.branchId})` : sql`true`,
          ),
        );
      assignedStaff = candidates.find((c) => !busy.has(c.id))?.id ?? null;
      if (!assignedStaff) throw new BookingConflict();
    }

    const [row] = await tx
      .insert(appointments)
      .values({
        businessId: input.business.id,
        branchId: input.branchId,
        staffId: assignedStaff,
        serviceId: service.id,
        customerId: customer.id,
        startsAt: start,
        endsAt: end,
        status: input.status ?? "confirmed",
        source: input.source ?? "dashboard",
        price: service.price,
        notes: input.notes || null,
        manageToken,
        createdBy: input.createdBy ?? null,
      })
      .returning({ id: appointments.id });

    return { id: row.id, staffId: assignedStaff };
  });

  const [staffRow] = created.staffId
    ? await db.select({ name: staff.name }).from(staff).where(eq(staff.id, created.staffId)).limit(1)
    : [null];

  return {
    id: created.id,
    manageToken,
    startsAt: start,
    endsAt: end,
    staffId: created.staffId,
    serviceName: service.name,
    staffName: staffRow?.name ?? null,
    customerId: customer.id,
    customerName: customer.name,
  };
}

export async function cancelAppointment(
  businessId: string,
  appointmentId: string,
  reason?: string,
): Promise<void> {
  await db
    .update(appointments)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason ?? null, updatedAt: new Date() })
    .where(and(eq(appointments.id, appointmentId), eq(appointments.businessId, businessId)));
}

export async function completeAppointment(business: Business, appointmentId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(appointments)
      .where(and(eq(appointments.id, appointmentId), eq(appointments.businessId, business.id)))
      .limit(1);
    if (!row || row.status === "completed") return;

    await tx
      .update(appointments)
      .set({ status: "completed", updatedAt: new Date() })
      .where(eq(appointments.id, row.id));

    await tx
      .update(customers)
      .set({
        visits: sql`${customers.visits} + 1`,
        totalSpent: sql`${customers.totalSpent} + ${row.price}`,
        loyaltyPoints: sql`${customers.loyaltyPoints} + ${Math.max(1, Math.floor(Number(row.price) / 10))}`,
        lastVisitAt: row.startsAt,
      })
      .where(eq(customers.id, row.customerId));

    // Append the money to the ledger with the price that was quoted on the booking,
    // so a later price change never rewrites what this visit earned.
    if (Number(row.price) > 0) {
      await tx.insert(servicePayments).values({
        businessId: business.id,
        branchId: row.branchId,
        appointmentId: row.id,
        customerId: row.customerId,
        kind: "charge",
        method: "cash",
        amount: Number(row.price).toFixed(2),
        expectedAmount: Number(row.price).toFixed(2),
        currency: business.currency,
        note: "appointment completed",
      });
    }
  });
}

export function bookingSlotLabel(iso: string, timeZone: string, locale: "en" | "ar"): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: locale === "en",
  }).format(date);
}

export function minutesLabel(minutes: number): string {
  return minutesToTime(minutes);
}
