/**
 * Money arithmetic, as pure functions.
 *
 * Four rules the reports depend on:
 *   1. Every amount is computed in minor units (piastres) and rounded once, so a
 *      total never disagrees with the sum of its rows by a piastre.
 *   2. Expected money and collected money are different numbers and are reported
 *      separately. A discount lowers what is owed; a surcharge raises it; a short
 *      payment leaves a balance; nothing rewrites the original quote.
 *   3. Nothing is ever edited. A correction is a new row, and a mistake is voided
 *      rather than deleted, so the trail survives.
 *   4. Rows are grouped by the bill they settle (an appointment or a queue ticket),
 *      because "paid" only means something per bill: three charges of 50 settle a
 *      150 haircut only when they are read together.
 */

export type PaymentKind = "charge" | "refund" | "adjustment" | "surcharge";
export type PaymentMethod = "cash" | "card" | "instapay" | "wallet" | "other";
export type PaymentStatus = "recorded" | "voided";

export const PAYMENT_KINDS: PaymentKind[] = ["charge", "refund", "adjustment", "surcharge"];
export const PAYMENT_METHODS: PaymentMethod[] = ["cash", "card", "instapay", "wallet", "other"];

export type LedgerRow = {
  id?: string | null;
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number | string;
  /** The quote snapshot. Only charge rows carry it, and only once per bill. */
  expectedAmount?: number | string | null;
  status: PaymentStatus;
  /** Appointment id or queue entry id. Rows without one stand alone. */
  billId?: string | null;
};

const toMinor = (value: number | string | null | undefined): number => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
};

const toMajor = (minor: number): number => Math.round(minor) / 100;

/**
 * What one row does to the cash box: charges add, refunds subtract.
 * Discounts and surcharges move no cash — they change what is owed — so they are
 * deliberately zero here, which keeps a drawer count matching the notes in it.
 */
export function signedMinor(row: LedgerRow): number {
  if (row.status === "voided") return 0;
  const amount = Math.abs(toMinor(row.amount));
  if (row.kind === "refund") return -amount;
  if (row.kind === "charge") return amount;
  return 0;
}

export type BillTotals = {
  billId: string | null;
  /** What was quoted before discounts and surcharges. */
  quoted: number;
  discounts: number;
  surcharges: number;
  /** quoted + surcharges − discounts: what the customer should have paid. */
  expected: number;
  /** Money received, net of refunds. */
  received: number;
  refunded: number;
  /** expected − received, never negative. */
  due: number;
  /** received − expected, never negative: change handed back or a credit. */
  overpaid: number;
  settled: boolean;
  /** Every non-voided row belonging to the bill. */
  rows: number;
};

type BillAcc = {
  key: string;
  billId: string | null;
  quotedMinor: number;
  quotedKnown: boolean;
  charges: number;
  refunds: number;
  discounts: number;
  surcharges: number;
  rows: number;
};

const billKeyOf = (row: LedgerRow, index: number): string =>
  row.billId ?? (row.id ? `row:${row.id}` : `solo:${index}`);

/** A visit that was served but never reached the ledger still owes its quote. */
export type OutstandingQuote = { billId: string; quoted: number | string };

function accumulate(rows: LedgerRow[], quotes: OutstandingQuote[] = []): Map<string, BillAcc> {
  const bills = new Map<string, BillAcc>();
  rows.forEach((row, index) => {
    if (row.status === "voided") return;
    const key = billKeyOf(row, index);
    let acc = bills.get(key);
    if (!acc) {
      acc = {
        key,
        billId: row.billId ?? null,
        quotedMinor: 0,
        quotedKnown: false,
        charges: 0,
        refunds: 0,
        discounts: 0,
        surcharges: 0,
        rows: 0,
      };
      bills.set(key, acc);
    }
    acc.rows += 1;
    const amount = Math.abs(toMinor(row.amount));
    if (row.kind === "charge") {
      acc.charges += amount;
      if (row.expectedAmount !== null && row.expectedAmount !== undefined) {
        // Several charges on one bill (a split payment) repeat the same quote, so
        // the quote is taken once, not summed.
        acc.quotedMinor = Math.max(acc.quotedMinor, toMinor(row.expectedAmount));
        acc.quotedKnown = true;
      }
    } else if (row.kind === "refund") {
      acc.refunds += amount;
    } else if (row.kind === "adjustment") {
      acc.discounts += amount;
    } else {
      acc.surcharges += amount;
    }
  });

  // Served visits the ledger has not seen yet: the quote is still owed, and a
  // discount recorded before the payment must apply to it.
  for (const quote of quotes) {
    const existing = bills.get(quote.billId);
    if (existing) {
      if (!existing.quotedKnown) {
        existing.quotedMinor = Math.max(0, toMinor(quote.quoted));
        existing.quotedKnown = true;
      }
      continue;
    }
    bills.set(quote.billId, {
      key: quote.billId,
      billId: quote.billId,
      quotedMinor: Math.max(0, toMinor(quote.quoted)),
      quotedKnown: true,
      charges: 0,
      refunds: 0,
      discounts: 0,
      surcharges: 0,
      rows: 0,
    });
  }

  for (const acc of bills.values()) {
    // Legacy rows (written before the ledger carried a quote) are treated as
    // quoted at what was received, so history does not invent a debt.
    if (!acc.quotedKnown) acc.quotedMinor = acc.charges;
  }
  return bills;
}

function totalsOf(acc: BillAcc): BillTotals {
  const expectedMinor = acc.quotedMinor + acc.surcharges - acc.discounts;
  const receivedMinor = acc.charges - acc.refunds;
  const diff = expectedMinor - receivedMinor;
  return {
    billId: acc.billId,
    quoted: toMajor(acc.quotedMinor),
    discounts: toMajor(acc.discounts),
    surcharges: toMajor(acc.surcharges),
    expected: toMajor(expectedMinor),
    received: toMajor(receivedMinor),
    refunded: toMajor(acc.refunds),
    due: toMajor(Math.max(0, diff)),
    overpaid: toMajor(Math.max(0, -diff)),
    settled: diff === 0,
    rows: acc.rows,
  };
}

/** Totals for a single bill (used by the "record payment" form). */
export function billTotals(rows: LedgerRow[], billId: string | null): BillTotals {
  const filtered = rows.filter((row) => (row.billId ?? null) === billId);
  const bills = accumulate(filtered);
  const first = bills.values().next();
  if (first.done) {
    return {
      billId,
      quoted: 0,
      discounts: 0,
      surcharges: 0,
      expected: 0,
      received: 0,
      refunded: 0,
      due: 0,
      overpaid: 0,
      settled: true,
      rows: 0,
    };
  }
  return totalsOf(first.value);
}

/** Per-bill totals, largest outstanding first — the finance chase list. */
export function summariseBills(rows: LedgerRow[], quotes: OutstandingQuote[] = []): BillTotals[] {
  const bills = [...accumulate(rows, quotes).values()].map(totalsOf);
  return bills.sort((a, b) => b.due - a.due || b.expected - a.expected);
}

export type LedgerSummary = {
  /** Money actually received for services, net of refunds. */
  collected: number;
  /** What the customers should have paid: quotes + surcharges − discounts. */
  expected: number;
  /** Quoted before discounts and surcharges. */
  quoted: number;
  /** Collected − expected: negative means customers still owe money. */
  variance: number;
  refunded: number;
  discounts: number;
  surcharges: number;
  charges: number;
  /** Still owed by customers, never negative. */
  outstanding: number;
  /** Money over-collected (change/credit), never negative. */
  overpaid: number;
  rows: number;
  bills: number;
  settledBills: number;
  byMethod: Record<string, number>;
};

/**
 * Summarise a period. Every total here is derived from the same per-bill grouping
 * as `summariseBills`, so a report and the bill list it links to always agree.
 */
export function summarise(rows: LedgerRow[], quotes: OutstandingQuote[] = []): LedgerSummary {
  const bills = summariseBills(rows, quotes);
  const live = rows.filter((row) => row.status !== "voided");

  let charges = 0;
  let refunded = 0;
  let discounts = 0;
  let surcharges = 0;
  const byMethodMinor = new Map<string, number>();

  for (const row of live) {
    const amount = Math.abs(toMinor(row.amount));
    if (row.kind === "charge") charges += amount;
    else if (row.kind === "refund") refunded += amount;
    else if (row.kind === "adjustment") discounts += amount;
    else surcharges += amount;
    byMethodMinor.set(row.method, (byMethodMinor.get(row.method) ?? 0) + signedMinor(row));
  }

  const collectedMinor = charges - refunded;
  const expectedMinor = bills.reduce((sum, bill) => sum + toMinor(bill.expected), 0);
  const byMethod: Record<string, number> = {};
  for (const [method, minor] of byMethodMinor) {
    if (minor !== 0) byMethod[method] = toMajor(minor);
  }

  return {
    collected: toMajor(collectedMinor),
    expected: toMajor(expectedMinor),
    quoted: toMajor(bills.reduce((sum, bill) => sum + toMinor(bill.quoted), 0)),
    variance: toMajor(collectedMinor - expectedMinor),
    refunded: toMajor(refunded),
    discounts: toMajor(discounts),
    surcharges: toMajor(surcharges),
    charges: toMajor(charges),
    outstanding: toMajor(bills.reduce((sum, bill) => sum + toMinor(bill.due), 0)),
    overpaid: toMajor(bills.reduce((sum, bill) => sum + toMinor(bill.overpaid), 0)),
    rows: live.length,
    bills: bills.length,
    settledBills: bills.filter((bill) => bill.settled).length,
    byMethod,
  };
}

export type Split = { method: PaymentMethod; amount: number };

/**
 * Splits one bill across payment methods (half cash, half card), keeping the total
 * exact. Returns an error code rather than silently dropping a piastre.
 */
export function splitPayment(
  total: number,
  splits: Split[],
): { ok: true; parts: Split[]; sum: number } | { ok: false; code: "negative" | "mismatch" | "empty" } {
  if (splits.length === 0) return { ok: false, code: "empty" };
  const parts: Split[] = [];
  let minor = 0;
  for (const split of splits) {
    const value = toMinor(split.amount);
    if (value < 0) return { ok: false, code: "negative" };
    if (value === 0) continue;
    parts.push({ method: split.method, amount: toMajor(value) });
    minor += value;
  }
  if (parts.length === 0) return { ok: false, code: "empty" };
  if (minor !== toMinor(total)) return { ok: false, code: "mismatch" };
  return { ok: true, parts, sum: toMajor(minor) };
}

/** Amount still owed for one bill given what has been received so far. */
export function balance(quoted: number, received: number): { due: number; overpaid: number; settled: boolean } {
  const diff = toMinor(quoted) - toMinor(received);
  return {
    due: toMajor(Math.max(0, diff)),
    overpaid: toMajor(Math.max(0, -diff)),
    settled: diff === 0,
  };
}

/**
 * End-of-day reconciliation for one drawer: what the ledger says against what was
 * counted in the box. `difference` is what a manager must be able to explain.
 * Discounts never move this number — they are not cash.
 */
export function reconcileDrawer(
  ledger: LedgerRow[],
  countedCash: number,
  method: PaymentMethod = "cash",
): { expectedCash: number; countedCash: number; difference: number; balanced: boolean } {
  const summary = summarise(ledger);
  const expectedCash = summary.byMethod[method] ?? 0;
  const difference = toMajor(toMinor(countedCash) - toMinor(expectedCash));
  return { expectedCash, countedCash: toMajor(toMinor(countedCash)), difference, balanced: difference === 0 };
}

/** Percentage of expected money actually collected, for the owner's dashboard. */
export function collectionRate(summary: LedgerSummary): number | null {
  if (summary.expected <= 0) return null;
  return Math.round((summary.collected / summary.expected) * 1000) / 10;
}
