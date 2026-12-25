/**
 * Money arithmetic, as pure functions.
 *
 * Three rules the reports depend on:
 *   1. Every amount is computed in minor units (piastres) and rounded once, so a
 *      total never disagrees with the sum of its rows by a piastre.
 *   2. Expected money and collected money are different numbers and are reported
 *      separately. A discount reduces expected; a short payment leaves a balance.
 *   3. Nothing is ever edited. A correction is a new row of kind `adjustment`, and
 *      a mistake is voided rather than deleted, so the trail survives.
 */

export type PaymentKind = "charge" | "refund" | "adjustment";
export type PaymentMethod = "cash" | "card" | "instapay" | "wallet" | "other";
export type PaymentStatus = "recorded" | "voided";

export type LedgerRow = {
  kind: PaymentKind;
  method: PaymentMethod;
  amount: number | string;
  expectedAmount?: number | string | null;
  status: PaymentStatus;
};

const toMinor = (value: number | string | null | undefined): number => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
};

const toMajor = (minor: number): number => Math.round(minor) / 100;

/** What one row does to the cash box: charges add, refunds subtract, adjustments signed by the caller. */
export function signedMinor(row: LedgerRow): number {
  if (row.status === "voided") return 0;
  const amount = Math.abs(toMinor(row.amount));
  if (row.kind === "refund") return -amount;
  if (row.kind === "adjustment") return -amount;
  return amount;
}

export type LedgerSummary = {
  /** Money actually received for services, net of refunds. */
  collected: number;
  /** Money quoted for the same services. */
  expected: number;
  /** Collected − expected: negative means the business gave away money. */
  variance: number;
  refunded: number;
  adjustments: number;
  charges: number;
  /** Still owed by customers, never negative. */
  outstanding: number;
  /** Money over-collected, never negative. */
  overpaid: number;
  rows: number;
  byMethod: Record<string, number>;
};

/**
 * Summarise a period. `expected` only counts rows that carry a quote, which is why
 * every charge written by the app records one.
 */
export function summarise(rows: LedgerRow[]): LedgerSummary {
  let charges = 0;
  let refunded = 0;
  let adjustments = 0;
  let expectedMinor = 0;
  const byMethodMinor = new Map<string, number>();

  for (const row of rows) {
    if (row.status === "voided") continue;
    const amount = Math.abs(toMinor(row.amount));
    if (row.kind === "charge") {
      charges += amount;
      if (row.expectedAmount !== null && row.expectedAmount !== undefined) expectedMinor += toMinor(row.expectedAmount);
      else expectedMinor += amount;
    } else if (row.kind === "refund") {
      refunded += amount;
    } else {
      adjustments += amount;
    }
  }

  const netMinor = charges - refunded - adjustments;
  const varianceMinor = netMinor - expectedMinor;

  // Per-method totals describe cash flow, so refunds are subtracted from the method
  // that took the money in the first place.
  for (const row of rows) {
    if (row.status === "voided") continue;
    const delta = signedMinor(row);
    byMethodMinor.set(row.method, (byMethodMinor.get(row.method) ?? 0) + delta);
  }

  const byMethod: Record<string, number> = {};
  for (const [method, minor] of byMethodMinor) byMethod[method] = toMajor(minor);

  return {
    collected: toMajor(netMinor),
    expected: toMajor(expectedMinor),
    variance: toMajor(varianceMinor),
    refunded: toMajor(refunded),
    adjustments: toMajor(adjustments),
    charges: toMajor(charges),
    outstanding: toMajor(Math.max(0, -varianceMinor)),
    overpaid: toMajor(Math.max(0, varianceMinor)),
    rows: rows.filter((row) => row.status !== "voided").length,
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

/** Percentage of quoted money actually collected, for the owner's dashboard. */
export function collectionRate(summary: LedgerSummary): number | null {
  if (summary.expected <= 0) return null;
  return Math.round((summary.collected / summary.expected) * 1000) / 10;
}
