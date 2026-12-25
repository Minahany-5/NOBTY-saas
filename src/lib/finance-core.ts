/**
 * Input rules for the money screens, kept out of the React layer so they can be
 * unit-tested and so every write path (form, export, future API) shares the same
 * refusals.
 *
 * These are deliberately strict: the ledger is append-only, so a wrong row can only
 * be voided and re-entered — refusing a bad entry up front is cheaper than a
 * correction trail that nobody can explain.
 */
import type { PaymentKind, PaymentMethod } from "./payments-core";

/**
 * The accepted values are repeated here (type-only import) so this module stays
 * importable by the plain-node test runner as well as the bundler. `test:finance`
 * asserts the two lists are identical, so they cannot drift apart.
 */
export const PAYMENT_KIND_VALUES = ["charge", "refund", "adjustment", "surcharge"] as const;
export const PAYMENT_METHOD_VALUES = ["cash", "card", "instapay", "wallet", "other"] as const;

export const MAX_ENTRY = 1_000_000;

export type PaymentInput = {
  kind: string;
  amount: string;
  method: string;
  note?: string | null;
};

export type BillState = {
  /** expected − collected for this bill, never negative. */
  due: number;
  /** money already received for this bill, net of refunds. */
  received: number;
  /** what the customer should pay: quotes + surcharges − discounts. */
  expected: number;
};

export type EntryIssue =
  | "ok"
  | "kind"
  | "method"
  | "amount"
  | "note_required"
  | "nothing_due"
  | "exceeds_due"
  | "exceeds_refund"
  | "discount_too_large";

/**
 * Parses an amount typed by a human: "150", "150.5", "150,50", " 1 200 ".
 * Returns null for anything that is not a positive money value with ≤2 decimals.
 */
export function parseAmount(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .replace(/[\s\u00a0\u202f]/g, "")
    .replace(/[,\u066c\u060c]/g, ".")
    .trim();
  if (!cleaned) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_ENTRY) return null;
  return Math.round(value * 100) / 100;
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (PAYMENT_METHOD_VALUES as readonly string[]).includes(value);
}

export function isPaymentKind(value: unknown): value is PaymentKind {
  return typeof value === "string" && (PAYMENT_KIND_VALUES as readonly string[]).includes(value);
}

/** Discounts, surcharges and refunds must carry a reason; a plain payment need not. */
export function needsNote(kind: PaymentKind): boolean {
  return kind !== "charge";
}

export type ValidatedEntry =
  | { ok: true; kind: PaymentKind; method: PaymentMethod; amount: number; note: string | null }
  | { ok: false; issue: EntryIssue };

/**
 * Validates one ledger entry against the state of the bill it is written against.
 * The caller passes the bill's current totals, so a payment can never be recorded
 * twice for the same money by two open tabs.
 */
export function validateEntry(input: PaymentInput, bill: BillState): ValidatedEntry {
  if (!isPaymentKind(input.kind)) return { ok: false, issue: "kind" };
  const kind = input.kind;
  if (!isPaymentMethod(input.method)) return { ok: false, issue: "method" };
  const method = input.method;

  const amount = parseAmount(input.amount);
  if (amount === null) return { ok: false, issue: "amount" };

  const note = (input.note ?? "").trim();
  if (needsNote(kind) && note.length < 3) return { ok: false, issue: "note_required" };

  if (kind === "charge") {
    if (bill.due <= 0) return { ok: false, issue: "nothing_due" };
    if (round2(amount) > round2(bill.due)) return { ok: false, issue: "exceeds_due" };
  } else if (kind === "refund") {
    if (round2(amount) > round2(bill.received)) return { ok: false, issue: "exceeds_refund" };
  } else if (kind === "adjustment") {
    if (round2(amount) > round2(bill.expected)) return { ok: false, issue: "discount_too_large" };
  }

  return { ok: true, kind, method, amount, note: note || null };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export type Period = "today" | "week" | "month" | "custom";

export const PERIODS: Period[] = ["today", "week", "month", "custom"];

export function isPeriod(value: unknown): value is Period {
  return typeof value === "string" && (PERIODS as string[]).includes(value);
}

/**
 * Resolves a report period to inclusive day keys (`YYYY-MM-DD`), which are then
 * converted to instants in the branch's own time zone — never the server's.
 */
export function periodKeys(
  period: Period,
  todayKey: string,
  from?: string | null,
  to?: string | null,
): { fromKey: string; toKey: string } | null {
  const shift = (key: string, days: number): string => {
    const [y, m, d] = key.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  if (period === "today") return { fromKey: todayKey, toKey: todayKey };
  if (period === "week") return { fromKey: shift(todayKey, -6), toKey: todayKey };
  if (period === "month") return { fromKey: `${todayKey.slice(0, 7)}-01`, toKey: todayKey };
  if (!from || !to) return null;
  const valid = (key: string) => /^\d{4}-\d{2}-\d{2}$/.test(key);
  if (!valid(from) || !valid(to)) return null;
  if (from > to) return null;
  return { fromKey: from, toKey: to };
}
