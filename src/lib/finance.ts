/**
 * Server-side finance queries and writes.
 *
 * Everything here reads or appends to `service_payments`; nothing updates a money
 * value in place. The page components stay thin, and the CSV export uses exactly the
 * same loaders as the screen, so what a manager sees and what they download are the
 * same numbers.
 */
import "server-only";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  appointments,
  branches,
  cashReconciliations,
  customers,
  queueEntries,
  servicePayments,
  services,
  staff,
  users,
} from "@/db/schema";
import { logAudit } from "./audit";
import { validateEntry, type PaymentInput } from "./finance-core";
import {
  billTotals,
  reconcileDrawer,
  summarise,
  summariseBills,
  type BillTotals,
  type LedgerRow,
  type LedgerSummary,
  type OutstandingQuote,
  type PaymentKind,
  type PaymentMethod,
} from "./payments-core";
import { endOfDayUtc, startOfDayUtc } from "./time";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type BillKind = "queue" | "appointment";
export type Range = { from: Date; to: Date };

export function rangeFromKeys(fromKey: string, toKey: string, timezone: string): Range {
  return { from: startOfDayUtc(fromKey, timezone), to: endOfDayUtc(toKey, timezone) };
}

export type LedgerEntryView = {
  id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number;
  expectedAmount: number | null;
  status: string;
  note: string | null;
  recordedAt: Date;
  recordedByName: string | null;
  billId: string | null;
  billKind: BillKind | null;
  customerName: string | null;
  staffId: string | null;
  staffName: string | null;
  branchId: string | null;
  branchName: string | null;
  serviceName: string | null;
};

const num = (value: string | number | null | undefined): number => Number(value ?? 0);

export type BillLabel = {
  customerName: string | null;
  staffId: string | null;
  staffName: string | null;
  branchId: string | null;
  branchName: string | null;
  serviceName: string | null;
};

/**
 * Looks up the human labels for a set of bills. Two small queries instead of one
 * wide join, because a payment can point at a ticket or at an appointment and
 * keeping that branch in SQL makes the query unreadable.
 */
async function billLabels(queueIds: string[], appointmentIds: string[]): Promise<Map<string, BillLabel>> {
  const labels = new Map<string, BillLabel>();
  if (queueIds.length > 0) {
    const rows = await db
      .select({
        id: queueEntries.id,
        customerName: customers.name,
        staffId: queueEntries.staffId,
        staffName: staff.name,
        branchId: queueEntries.branchId,
        branchName: branches.name,
        serviceName: services.name,
      })
      .from(queueEntries)
      .leftJoin(customers, eq(customers.id, queueEntries.customerId))
      .leftJoin(staff, eq(staff.id, queueEntries.staffId))
      .leftJoin(branches, eq(branches.id, queueEntries.branchId))
      .leftJoin(services, eq(services.id, queueEntries.serviceId))
      .where(inArray(queueEntries.id, queueIds));
    for (const row of rows) {
      labels.set(row.id, {
        customerName: row.customerName,
        staffId: row.staffId,
        staffName: row.staffName,
        branchId: row.branchId,
        branchName: row.branchName,
        serviceName: row.serviceName,
      });
    }
  }
  if (appointmentIds.length > 0) {
    const rows = await db
      .select({
        id: appointments.id,
        customerName: customers.name,
        staffId: appointments.staffId,
        staffName: staff.name,
        branchId: appointments.branchId,
        branchName: branches.name,
        serviceName: services.name,
      })
      .from(appointments)
      .leftJoin(customers, eq(customers.id, appointments.customerId))
      .leftJoin(staff, eq(staff.id, appointments.staffId))
      .leftJoin(branches, eq(branches.id, appointments.branchId))
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .where(inArray(appointments.id, appointmentIds));
    for (const row of rows) {
      labels.set(row.id, {
        customerName: row.customerName,
        staffId: row.staffId,
        staffName: row.staffName,
        branchId: row.branchId,
        branchName: row.branchName,
        serviceName: row.serviceName,
      });
    }
  }
  return labels;
}

/** Recent ledger rows for the business, most recent first. */
export async function loadLedger(input: {
  businessId: string;
  range: Range;
  branchId?: string | null;
  limit?: number;
}): Promise<LedgerEntryView[]> {
  const filters = [
    eq(servicePayments.businessId, input.businessId),
    gte(servicePayments.recordedAt, input.range.from),
    lte(servicePayments.recordedAt, input.range.to),
  ];
  if (input.branchId) filters.push(eq(servicePayments.branchId, input.branchId));

  const rows = await db
    .select({
      id: servicePayments.id,
      kind: servicePayments.kind,
      method: servicePayments.method,
      amount: servicePayments.amount,
      expectedAmount: servicePayments.expectedAmount,
      status: servicePayments.status,
      note: servicePayments.note,
      recordedAt: servicePayments.recordedAt,
      recordedByName: users.name,
      queueEntryId: servicePayments.queueEntryId,
      appointmentId: servicePayments.appointmentId,
      branchId: servicePayments.branchId,
    })
    .from(servicePayments)
    .leftJoin(users, eq(users.id, servicePayments.recordedBy))
    .where(and(...filters))
    .orderBy(desc(servicePayments.recordedAt))
    .limit(input.limit ?? 500);

  const labels = await billLabels(
    [...new Set(rows.map((row) => row.queueEntryId).filter(Boolean) as string[])],
    [...new Set(rows.map((row) => row.appointmentId).filter(Boolean) as string[])],
  );

  return rows.map((row) => {
    const billId = row.queueEntryId ?? row.appointmentId ?? null;
    const label = billId ? labels.get(billId) : undefined;
    return {
      id: row.id,
      kind: row.kind as PaymentKind,
      method: row.method as PaymentMethod,
      amount: num(row.amount),
      expectedAmount: row.expectedAmount === null ? null : num(row.expectedAmount),
      status: row.status,
      note: row.note,
      recordedAt: row.recordedAt,
      recordedByName: row.recordedByName ?? null,
      billId,
      billKind: row.queueEntryId ? "queue" : row.appointmentId ? "appointment" : null,
      customerName: label?.customerName ?? null,
      staffId: label?.staffId ?? null,
      staffName: label?.staffName ?? null,
      branchId: row.branchId ?? label?.branchId ?? null,
      branchName: label?.branchName ?? null,
      serviceName: label?.serviceName ?? null,
    };
  });
}

export type ServedVisit = BillLabel & {
  billId: string;
  billKind: BillKind;
  price: number;
  at: Date;
};

/**
 * Visits that were actually served inside the range: completed appointments and
 * tickets closed as done. These are the bills a customer can still owe money on,
 * whether or not the ledger has heard about them yet.
 */
export async function loadServedVisits(input: {
  businessId: string;
  range: Range;
  branchId?: string | null;
}): Promise<ServedVisit[]> {
  const queueFilters = [
    eq(queueEntries.businessId, input.businessId),
    eq(queueEntries.status, "done"),
    gte(queueEntries.completedAt, input.range.from),
    lte(queueEntries.completedAt, input.range.to),
  ];
  const appointmentFilters = [
    eq(appointments.businessId, input.businessId),
    eq(appointments.status, "completed"),
    gte(appointments.startsAt, input.range.from),
    lte(appointments.startsAt, input.range.to),
  ];
  if (input.branchId) {
    queueFilters.push(eq(queueEntries.branchId, input.branchId));
    appointmentFilters.push(eq(appointments.branchId, input.branchId));
  }

  const [queueRows, appointmentRows] = await Promise.all([
    db
      .select({
        id: queueEntries.id,
        branchId: queueEntries.branchId,
        branchName: branches.name,
        staffId: queueEntries.staffId,
        staffName: staff.name,
        customerName: customers.name,
        serviceName: services.name,
        price: queueEntries.price,
        at: queueEntries.completedAt,
      })
      .from(queueEntries)
      .leftJoin(branches, eq(branches.id, queueEntries.branchId))
      .leftJoin(staff, eq(staff.id, queueEntries.staffId))
      .leftJoin(customers, eq(customers.id, queueEntries.customerId))
      .leftJoin(services, eq(services.id, queueEntries.serviceId))
      .where(and(...queueFilters))
      .orderBy(desc(queueEntries.completedAt)),
    db
      .select({
        id: appointments.id,
        branchId: appointments.branchId,
        branchName: branches.name,
        staffId: appointments.staffId,
        staffName: staff.name,
        customerName: customers.name,
        serviceName: services.name,
        price: appointments.price,
        at: appointments.startsAt,
      })
      .from(appointments)
      .leftJoin(branches, eq(branches.id, appointments.branchId))
      .leftJoin(staff, eq(staff.id, appointments.staffId))
      .leftJoin(customers, eq(customers.id, appointments.customerId))
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .where(and(...appointmentFilters))
      .orderBy(desc(appointments.startsAt)),
  ]);

  return [
    ...queueRows.map((row) => ({
      billId: row.id,
      billKind: "queue" as const,
      branchId: row.branchId,
      branchName: row.branchName,
      staffId: row.staffId,
      staffName: row.staffName,
      customerName: row.customerName,
      serviceName: row.serviceName,
      price: num(row.price),
      at: row.at ?? input.range.from,
    })),
    ...appointmentRows.map((row) => ({
      billId: row.id,
      billKind: "appointment" as const,
      branchId: row.branchId,
      branchName: row.branchName,
      staffId: row.staffId,
      staffName: row.staffName,
      customerName: row.customerName,
      serviceName: row.serviceName,
      price: num(row.price),
      at: row.at,
    })),
  ];
}

export type BillView = BillTotals & {
  billKind: BillKind | null;
  branchId: string | null;
  branchName: string | null;
  staffName: string | null;
  customerName: string | null;
  serviceName: string | null;
  visitedAt: Date | null;
};

export type FinanceOverview = {
  entries: LedgerEntryView[];
  summary: LedgerSummary;
  bills: BillView[];
  byBranch: { branchId: string | null; name: string; summary: LedgerSummary }[];
  byStaff: { staffId: string | null; name: string; summary: LedgerSummary }[];
  byDay: { day: string; collected: number; expected: number }[];
  reconciliations: {
    id: string;
    day: string;
    branchName: string | null;
    expectedCash: number;
    countedCash: number;
    difference: number;
    note: string | null;
    closedAt: Date;
  }[];
};

export const toLedgerRow = (entry: LedgerEntryView): LedgerRow => ({
  id: entry.id,
  kind: entry.kind,
  method: entry.method,
  amount: entry.amount,
  expectedAmount: entry.expectedAmount,
  status: entry.status === "voided" ? "voided" : "recorded",
  billId: entry.billId,
});

/** Everything the finance screen and the CSV export need, in one consistent read. */
export async function loadFinanceOverview(input: {
  businessId: string;
  timezone: string;
  range: Range;
  branchId?: string | null;
  fromKey: string;
  toKey: string;
}): Promise<FinanceOverview> {
  const [entries, visits, reconciliations] = await Promise.all([
    loadLedger({ businessId: input.businessId, range: input.range, branchId: input.branchId }),
    loadServedVisits({ businessId: input.businessId, range: input.range, branchId: input.branchId }),
    db
      .select({
        id: cashReconciliations.id,
        day: cashReconciliations.day,
        branchName: branches.name,
        expectedCash: cashReconciliations.expectedCash,
        countedCash: cashReconciliations.countedCash,
        difference: cashReconciliations.difference,
        note: cashReconciliations.note,
        closedAt: cashReconciliations.closedAt,
      })
      .from(cashReconciliations)
      .leftJoin(branches, eq(branches.id, cashReconciliations.branchId))
      .where(
        and(
          eq(cashReconciliations.businessId, input.businessId),
          gte(cashReconciliations.day, input.fromKey),
          lte(cashReconciliations.day, input.toKey),
        ),
      )
      .orderBy(desc(cashReconciliations.closedAt))
      .limit(30),
  ]);

  const ledgerRows = entries.map(toLedgerRow);

  // A bill is "quoted" once a live charge has been written for it. Anything else —
  // no rows at all, or only a discount/refund so far — still carries the visit's
  // quote, otherwise a discount recorded before payment would make the debt vanish.
  const quotedBills = new Set(
    ledgerRows
      .filter((row) => row.kind === "charge" && row.status !== "voided" && row.billId)
      .map((row) => row.billId as string),
  );
  const quotes: OutstandingQuote[] = visits
    .filter((visit) => !quotedBills.has(visit.billId) && visit.price > 0)
    .map((visit) => ({ billId: visit.billId, quoted: visit.price }));

  const summary = summarise(ledgerRows, quotes);
  const visitById = new Map(visits.map((visit) => [visit.billId, visit]));
  const entryByBill = new Map<string, LedgerEntryView>();
  for (const entry of entries) {
    if (entry.billId && !entryByBill.has(entry.billId)) entryByBill.set(entry.billId, entry);
  }

  const bills: BillView[] = summariseBills(ledgerRows, quotes).map((bill) => {
    const visit = bill.billId ? visitById.get(bill.billId) : undefined;
    const entry = bill.billId ? entryByBill.get(bill.billId) : undefined;
    return {
      ...bill,
      billKind: visit?.billKind ?? entry?.billKind ?? null,
      branchId: visit?.branchId ?? entry?.branchId ?? null,
      branchName: visit?.branchName ?? entry?.branchName ?? null,
      staffName: visit?.staffName ?? entry?.staffName ?? null,
      customerName: visit?.customerName ?? entry?.customerName ?? null,
      serviceName: visit?.serviceName ?? entry?.serviceName ?? null,
      visitedAt: visit?.at ?? entry?.recordedAt ?? null,
    };
  });

  const grouped = (key: (row: LedgerEntryView) => string) => {
    const map = new Map<string, LedgerRow[]>();
    for (const entry of entries) {
      const groupKey = key(entry);
      const row = toLedgerRow(entry);
      const bucket = map.get(groupKey);
      if (bucket) bucket.push(row);
      else map.set(groupKey, [row]);
    }
    return map;
  };

  const branchMap = grouped((row) => row.branchName ?? "—");
  const branchIds = new Map<string, string | null>();
  for (const entry of entries) branchIds.set(entry.branchName ?? "—", entry.branchId);
  const staffMap = grouped((row) => row.staffName ?? "—");
  const staffIds = new Map<string, string | null>();
  for (const entry of entries) staffIds.set(entry.staffName ?? "—", entry.staffId);

  const dayMap = grouped((row) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: input.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(row.recordedAt),
  );

  return {
    entries,
    summary,
    bills,
    byBranch: [...branchMap.entries()]
      .map(([name, rows]) => ({ branchId: branchIds.get(name) ?? null, name, summary: summarise(rows) }))
      .sort((a, b) => b.summary.collected - a.summary.collected),
    byStaff: [...staffMap.entries()]
      .map(([name, rows]) => ({ staffId: staffIds.get(name) ?? null, name, summary: summarise(rows) }))
      .sort((a, b) => b.summary.collected - a.summary.collected),
    byDay: [...dayMap.entries()]
      .map(([day, rows]) => {
        const daySummary = summarise(rows);
        return { day, collected: daySummary.collected, expected: daySummary.expected };
      })
      .sort((a, b) => (a.day < b.day ? 1 : -1)),
    reconciliations: reconciliations.map((row) => ({
      id: row.id,
      day: row.day,
      branchName: row.branchName,
      expectedCash: num(row.expectedCash),
      countedCash: num(row.countedCash),
      difference: num(row.difference),
      note: row.note,
      closedAt: row.closedAt,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

export type WriteResult =
  | { ok: true; amount: number; method: PaymentMethod; kind: PaymentKind }
  | { ok: false; issue: string };

async function lockBill(
  tx: Tx,
  billKind: BillKind,
  billId: string,
  businessId: string,
): Promise<{ branchId: string | null; customerId: string; quote: number } | null> {
  if (billKind === "queue") {
    const [row] = await tx
      .select({ branchId: queueEntries.branchId, customerId: queueEntries.customerId, price: queueEntries.price })
      .from(queueEntries)
      .where(and(eq(queueEntries.id, billId), eq(queueEntries.businessId, businessId)))
      .for("update")
      .limit(1);
    return row ? { branchId: row.branchId, customerId: row.customerId, quote: num(row.price) } : null;
  }
  const [row] = await tx
    .select({ branchId: appointments.branchId, customerId: appointments.customerId, price: appointments.price })
    .from(appointments)
    .where(and(eq(appointments.id, billId), eq(appointments.businessId, businessId)))
    .for("update")
    .limit(1);
  return row ? { branchId: row.branchId, customerId: row.customerId, quote: num(row.price) } : null;
}

async function billLedgerRows(tx: Tx, billKind: BillKind, billId: string): Promise<LedgerRow[]> {
  const rows = await tx
    .select({
      id: servicePayments.id,
      kind: servicePayments.kind,
      method: servicePayments.method,
      amount: servicePayments.amount,
      expectedAmount: servicePayments.expectedAmount,
      status: servicePayments.status,
    })
    .from(servicePayments)
    .where(billKind === "queue" ? eq(servicePayments.queueEntryId, billId) : eq(servicePayments.appointmentId, billId));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as PaymentKind,
    method: row.method as PaymentMethod,
    amount: num(row.amount),
    expectedAmount: row.expectedAmount === null ? null : num(row.expectedAmount),
    status: row.status === "voided" ? "voided" : "recorded",
    billId,
  }));
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Appends one or more ledger entries against a bill, in a single transaction.
 *
 * The bill row is locked for the duration, so two phones pressing "record payment"
 * at the same time queue behind each other and the second one sees the first one's
 * money. A split payment is two entries that succeed or fail together.
 */
export async function recordEntries(input: {
  businessId: string;
  billKind: BillKind;
  billId: string;
  entries: PaymentInput[];
  actorUserId: string | null;
}): Promise<WriteResult> {
  if (input.entries.length === 0) return { ok: false, issue: "empty" };

  return db.transaction(async (tx) => {
    const bill = await lockBill(tx, input.billKind, input.billId, input.businessId);
    if (!bill) return { ok: false as const, issue: "bill" };

    const existing = await billLedgerRows(tx, input.billKind, input.billId);
    const totals = billTotals(existing, input.billId);
    // The quote comes from the ledger once a charge exists, otherwise from the
    // price snapshot taken when the visit was created.
    const quote = totals.quoted > 0 ? totals.quoted : bill.quote;

    let received = totals.received;
    let state = {
      due: round2(round2(quote + totals.surcharges - totals.discounts) - received),
      received,
      expected: round2(quote + totals.surcharges - totals.discounts),
    };

    const validatedRows: { kind: PaymentKind; method: PaymentMethod; amount: number; note: string | null }[] = [];
    for (const entry of input.entries) {
      const validated = validateEntry(entry, state);
      if (!validated.ok) return { ok: false as const, issue: validated.issue };
      validatedRows.push(validated);
      // Each row changes the state the next row is checked against, so a split
      // cannot be recorded twice or over the amount owed.
      if (validated.kind === "charge") {
        received = round2(received + validated.amount);
        state = { ...state, received, due: round2(state.due - validated.amount) };
      }
    }

    for (const row of validatedRows) {
      await tx.insert(servicePayments).values({
        businessId: input.businessId,
        branchId: bill.branchId,
        ...(input.billKind === "queue" ? { queueEntryId: input.billId } : { appointmentId: input.billId }),
        customerId: bill.customerId,
        kind: row.kind,
        method: row.method,
        amount: row.amount.toFixed(2),
        // The quote travels with the charge that settles it, so the bill can be
        // reconstructed from the ledger alone, years later.
        expectedAmount: row.kind === "charge" ? quote.toFixed(2) : null,
        note: row.note ?? (row.kind === "charge" ? "payment recorded" : null),
        recordedBy: input.actorUserId,
      });
    }

    for (const row of validatedRows) {
      await logAudit(
        {
          businessId: input.businessId,
          actorUserId: input.actorUserId,
          action: `finance.${row.kind}_recorded`,
          entity: input.billKind === "queue" ? "queue_entry" : "appointment",
          entityId: input.billId,
          meta: { amount: row.amount, method: row.method, note: row.note },
        },
        tx,
      );
    }

    const first = validatedRows[0];
    return { ok: true as const, amount: first.amount, method: first.method, kind: first.kind };
  });
}

/** Single-entry convenience wrapper around `recordEntries`. */
export async function recordEntry(input: {
  businessId: string;
  billKind: BillKind;
  billId: string;
  entry: PaymentInput;
  actorUserId: string | null;
}): Promise<WriteResult> {
  return recordEntries({
    businessId: input.businessId,
    billKind: input.billKind,
    billId: input.billId,
    entries: [input.entry],
    actorUserId: input.actorUserId,
  });
}

/** Voids a mistaken row without deleting it. The row stays visible, marked. */
export async function voidEntry(input: {
  businessId: string;
  entryId: string;
  reason: string;
  actorUserId: string | null;
}): Promise<{ ok: true } | { ok: false; issue: "missing" | "already_voided" | "reason" }> {
  const reason = input.reason.trim();
  if (reason.length < 3) return { ok: false, issue: "reason" };
  const guardedReason = reason.slice(0, 200);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: servicePayments.id, status: servicePayments.status })
      .from(servicePayments)
      .where(and(eq(servicePayments.id, input.entryId), eq(servicePayments.businessId, input.businessId)))
      .for("update")
      .limit(1);
    if (!row) return { ok: false as const, issue: "missing" as const };
    if (row.status === "voided") return { ok: false as const, issue: "already_voided" as const };

    await tx
      .update(servicePayments)
      .set({
        status: "voided",
        voidedAt: new Date(),
        note: sql`left(coalesce(${servicePayments.note} || ' · ', ''), 400) || ${"voided: " + guardedReason}`,
      })
      .where(and(eq(servicePayments.id, input.entryId), eq(servicePayments.status, "recorded")));

    await logAudit(
      {
        businessId: input.businessId,
        actorUserId: input.actorUserId,
        action: "finance.entry_voided",
        entity: "service_payment",
        entityId: input.entryId,
        meta: { reason: guardedReason },
      },
      tx,
    );
    return { ok: true as const };
  });
}

/**
 * Closes a drawer for one branch and one business day. A close is a new row, never
 * an edit, so re-closing after a late payment leaves both statements in history.
 */
export async function closeDrawer(input: {
  businessId: string;
  timezone: string;
  branchId: string | null;
  day: string;
  countedCash: number;
  note: string | null;
  currency: string;
  actorUserId: string | null;
}): Promise<{ ok: true; expectedCash: number; difference: number } | { ok: false; issue: string }> {
  const range = rangeFromKeys(input.day, input.day, input.timezone);
  const entries = await loadLedger({
    businessId: input.businessId,
    range,
    branchId: input.branchId,
    limit: 5000,
  });
  const ledgerRows = entries.map(toLedgerRow);
  const drawer = reconcileDrawer(ledgerRows, input.countedCash, "cash");
  const summary = summarise(ledgerRows);

  const [row] = await db
    .insert(cashReconciliations)
    .values({
      businessId: input.businessId,
      branchId: input.branchId,
      day: input.day,
      currency: input.currency,
      expectedCash: drawer.expectedCash.toFixed(2),
      countedCash: drawer.countedCash.toFixed(2),
      difference: drawer.difference.toFixed(2),
      byMethod: summary.byMethod,
      note: input.note,
      closedBy: input.actorUserId,
    })
    .returning({ id: cashReconciliations.id });

  await logAudit({
    businessId: input.businessId,
    actorUserId: input.actorUserId,
    action: "finance.drawer_closed",
    entity: "cash_reconciliation",
    entityId: row?.id,
    meta: { day: input.day, expected: drawer.expectedCash, counted: drawer.countedCash, difference: drawer.difference },
  });

  return { ok: true as const, expectedCash: drawer.expectedCash, difference: drawer.difference };
}

/** One bill's ledger rows, for its detail panel. */
export async function loadBillEntries(input: {
  businessId: string;
  billKind: BillKind;
  billId: string;
}): Promise<LedgerEntryView[]> {
  const column = input.billKind === "queue" ? servicePayments.queueEntryId : servicePayments.appointmentId;
  const rows = await db
    .select({
      id: servicePayments.id,
      kind: servicePayments.kind,
      method: servicePayments.method,
      amount: servicePayments.amount,
      expectedAmount: servicePayments.expectedAmount,
      status: servicePayments.status,
      note: servicePayments.note,
      recordedAt: servicePayments.recordedAt,
      recordedByName: users.name,
      branchId: servicePayments.branchId,
    })
    .from(servicePayments)
    .leftJoin(users, eq(users.id, servicePayments.recordedBy))
    .where(and(eq(servicePayments.businessId, input.businessId), eq(column, input.billId)))
    .orderBy(asc(servicePayments.recordedAt));

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as PaymentKind,
    method: row.method as PaymentMethod,
    amount: num(row.amount),
    expectedAmount: row.expectedAmount === null ? null : num(row.expectedAmount),
    status: row.status,
    note: row.note,
    recordedAt: row.recordedAt,
    recordedByName: row.recordedByName ?? null,
    billId: input.billId,
    billKind: input.billKind,
    customerName: null,
    staffId: null,
    staffName: null,
    branchId: row.branchId,
    branchName: null,
    serviceName: null,
  }));
}
