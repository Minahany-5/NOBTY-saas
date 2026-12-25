#!/usr/bin/env node
/**
 * Unit tests for the input rules of the money screens (src/lib/finance-core.ts).
 *
 * These rules are what stops a bad row reaching an append-only ledger: an amount
 * that cannot be parsed, a payment larger than the debt, a refund larger than what
 * was collected, a discount bigger than the bill, or an adjustment with no reason.
 */
import assert from "node:assert/strict";
import {
  isPaymentKind,
  needsNote,
  parseAmount,
  PAYMENT_KIND_VALUES,
  PAYMENT_METHOD_VALUES,
  periodKeys,
  validateEntry,
} from "../src/lib/finance-core.ts";
import { PAYMENT_KINDS, PAYMENT_METHODS } from "../src/lib/payments-core.ts";

const checks = [];
const test = (name, run) => {
  try {
    run();
    checks.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
};

const bill = (over = {}) => ({ due: 150, received: 0, expected: 150, ...over });

test("amounts are parsed from what a human types", () => {
  assert.equal(parseAmount("150"), 150);
  assert.equal(parseAmount("150.5"), 150.5);
  assert.equal(parseAmount("150,50"), 150.5);
  assert.equal(parseAmount(" 1 200 "), 1200);
  assert.equal(parseAmount("0.05"), 0.05);
});

test("refusing amounts that are not money", () => {
  for (const bad of ["", "  ", "abc", "-5", "0", "0.00", "1.234", "1e5", "1,000.999", "12.3.4", null, undefined]) {
    assert.equal(parseAmount(bad), null, `expected ${JSON.stringify(bad)} to be refused`);
  }
  assert.equal(parseAmount("1000001"), null, "above the hard cap");
});

test("a payment is accepted up to the amount owed", () => {
  const result = validateEntry({ kind: "charge", amount: "150", method: "cash" }, bill());
  assert.equal(result.ok, true);
  assert.equal(result.amount, 150);
  assert.equal(result.note, null);
});

test("a partial payment is accepted", () => {
  const result = validateEntry({ kind: "charge", amount: "50", method: "instapay" }, bill());
  assert.equal(result.ok, true);
});

test("a payment larger than the debt is refused", () => {
  const result = validateEntry({ kind: "charge", amount: "151", method: "cash" }, bill());
  assert.equal(result.ok, false);
  assert.equal(result.issue, "exceeds_due");
});

test("a payment on a settled bill is refused, so a double tap cannot charge twice", () => {
  const result = validateEntry({ kind: "charge", amount: "150", method: "cash" }, bill({ due: 0 }));
  assert.equal(result.ok, false);
  assert.equal(result.issue, "nothing_due");
});

test("an unknown method or kind is refused", () => {
  assert.equal(validateEntry({ kind: "charge", amount: "10", method: "bitcoin" }, bill()).issue, "method");
  assert.equal(validateEntry({ kind: "gift", amount: "10", method: "cash" }, bill()).issue, "kind");
});

test("a refund cannot exceed what was collected", () => {
  const result = validateEntry(
    { kind: "refund", amount: "80", method: "cash", note: "damaged" },
    bill({ due: 0, received: 50, expected: 50 }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.issue, "exceeds_refund");

  const ok = validateEntry(
    { kind: "refund", amount: "50", method: "cash", note: "damaged" },
    bill({ due: 0, received: 50, expected: 50 }),
  );
  assert.equal(ok.ok, true);
});

test("a discount cannot be larger than the expected amount", () => {
  const result = validateEntry({ kind: "adjustment", amount: "200", method: "other", note: "loyalty" }, bill());
  assert.equal(result.ok, false);
  assert.equal(result.issue, "discount_too_large");
});

test("a discount that exactly equals the bill is allowed", () => {
  const result = validateEntry({ kind: "adjustment", amount: "150", method: "other", note: "free visit" }, bill());
  assert.equal(result.ok, true);
});

test("discounts, surcharges and refunds need a reason", () => {
  assert.equal(needsNote("charge"), false);
  assert.equal(needsNote("adjustment"), true);
  const result = validateEntry({ kind: "adjustment", amount: "10", method: "other", note: "" }, bill());
  assert.equal(result.ok, false);
  assert.equal(result.issue, "note_required");
});

test("an extra charge needs a reason but has no upper limit but the hard cap", () => {
  const result = validateEntry({ kind: "surcharge", amount: "300", method: "other", note: "extra colour" }, bill());
  assert.equal(result.ok, true);
});

test("kinds are recognised case-sensitively", () => {
  assert.equal(isPaymentKind("charge"), true);
  assert.equal(isPaymentKind("Charge"), false);
  assert.equal(isPaymentKind("voided"), false);
});

test("period keys resolve from a day key", () => {
  assert.deepEqual(periodKeys("today", "2026-12-24"), { fromKey: "2026-12-24", toKey: "2026-12-24" });
  assert.deepEqual(periodKeys("week", "2026-12-24"), { fromKey: "2026-12-18", toKey: "2026-12-24" });
  assert.deepEqual(periodKeys("month", "2026-12-24"), { fromKey: "2026-12-01", toKey: "2026-12-24" });
});

test("a week crossing a month boundary is handled", () => {
  assert.deepEqual(periodKeys("week", "2027-01-03"), { fromKey: "2026-12-28", toKey: "2027-01-03" });
});

test("a custom period needs two valid keys in the right order", () => {
  assert.deepEqual(periodKeys("custom", "2026-12-24", "2026-12-01", "2026-12-10"), {
    fromKey: "2026-12-01",
    toKey: "2026-12-10",
  });
  assert.equal(periodKeys("custom", "2026-12-24", "2026-12-10", "2026-12-01"), null);
  assert.equal(periodKeys("custom", "2026-12-24", "10/12/2026", "2026-12-24"), null);
  assert.equal(periodKeys("custom", "2026-12-24"), null);
});

test("the accepted kinds and methods match the ledger's own lists", () => {
  assert.deepEqual([...PAYMENT_KIND_VALUES], [...PAYMENT_KINDS]);
  assert.deepEqual([...PAYMENT_METHOD_VALUES], [...PAYMENT_METHODS]);
});

const failed = checks.filter((check) => !check.ok).length;
console.log(`\nFinance input rules: ${checks.length - failed}/${checks.length} checks passed.`);
process.exit(failed === 0 ? 0 : 1);
