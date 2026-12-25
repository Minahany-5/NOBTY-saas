#!/usr/bin/env node
/**
 * Unit tests for the money ledger arithmetic (src/lib/payments-core.ts).
 * Covers rounding, mixed methods, partial payments, refunds, voids and the
 * expected-vs-collected split that reports depend on.
 */
import assert from "node:assert/strict";
import {
  balance,
  collectionRate,
  reconcileDrawer,
  signedMinor,
  splitPayment,
  summarise,
} from "../src/lib/payments-core.ts";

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

const charge = (amount, extra = {}) => ({ kind: "charge", method: "cash", amount, expectedAmount: amount, status: "recorded", ...extra });

test("a single cash charge is collected and expected", () => {
  const summary = summarise([charge(150)]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.expected, 150);
  assert.equal(summary.variance, 0);
});

test("two visits add up exactly, with no floating point drift", () => {
  const summary = summarise([charge(0.1), charge(0.2)]);
  assert.equal(summary.collected, 0.3);
});

test("a discount is an adjustment, not an edit of the original charge", () => {
  const summary = summarise([charge(150), { kind: "adjustment", method: "cash", amount: 20, status: "recorded" }]);
  assert.equal(summary.charges, 150);
  assert.equal(summary.collected, 130);
  assert.equal(summary.expected, 150);
  assert.equal(summary.variance, -20);
});

test("a short payment leaves an outstanding balance", () => {
  const summary = summarise([{ kind: "charge", method: "cash", amount: 100, expectedAmount: 150, status: "recorded" }]);
  assert.equal(summary.collected, 100);
  assert.equal(summary.expected, 150);
  assert.equal(summary.outstanding, 50);
});

test("a full refund zeroes the day's collection", () => {
  const summary = summarise([charge(150), { kind: "refund", method: "cash", amount: 150, status: "recorded" }]);
  assert.equal(summary.collected, 0);
  assert.equal(summary.refunded, 150);
});

test("a partial refund keeps the rest", () => {
  const summary = summarise([charge(200), { kind: "refund", method: "card", amount: 50, status: "recorded" }]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.refunded, 50);
});

test("a voided row disappears from the totals but not from history", () => {
  const summary = summarise([charge(150), charge(150, { status: "voided" })]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.rows, 1);
});

test("money is summarised per method", () => {
  const summary = summarise([
    charge(100, { method: "cash" }),
    charge(50, { method: "card" }),
    { kind: "refund", method: "card", amount: 50, status: "recorded" },
  ]);
  assert.equal(summary.byMethod.cash, 100);
  assert.equal(summary.byMethod.card, 0);
});

test("a mixed payment splits the bill exactly", () => {
  const decision = splitPayment(150, [
    { method: "cash", amount: 100 },
    { method: "card", amount: 50 },
  ]);
  assert.equal(decision.ok, true);
  assert.equal(decision.sum, 150);
});

test("a split that does not add up is refused instead of rounded", () => {
  const decision = splitPayment(150, [{ method: "cash", amount: 100 }]);
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "mismatch");
});

test("a split with an empty part drops the zero without failing", () => {
  const decision = splitPayment(150, [
    { method: "cash", amount: 150 },
    { method: "card", amount: 0 },
  ]);
  assert.equal(decision.ok, true);
  assert.equal(decision.parts.length, 1);
});

test("no split parts at all is refused", () => {
  assert.equal(splitPayment(100, []).ok, false);
});

test("a negative split part is refused", () => {
  const decision = splitPayment(100, [{ method: "cash", amount: -10 }]);
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "negative");
});

test("balance tells due from overpaid", () => {
  assert.deepEqual(balance(150, 100), { due: 50, overpaid: 0, settled: false });
  assert.deepEqual(balance(150, 150), { due: 0, overpaid: 0, settled: true });
  assert.deepEqual(balance(150, 200), { due: 0, overpaid: 50, settled: false });
});

test("drawer reconciliation matches cash in the box", () => {
  const ledger = [charge(100, { method: "cash" }), charge(50, { method: "card" })];
  const result = reconcileDrawer(ledger, 100);
  assert.equal(result.expectedCash, 100);
  assert.equal(result.difference, 0);
  assert.equal(result.balanced, true);
});

test("drawer reconciliation reports a shortage", () => {
  const result = reconcileDrawer([charge(100, { method: "cash" })], 90);
  assert.equal(result.difference, -10);
  assert.equal(result.balanced, false);
});

test("collection rate is a percentage, and undefined with nothing quoted", () => {
  assert.equal(collectionRate(summarise([{ kind: "charge", method: "cash", amount: 100, expectedAmount: 150, status: "recorded" }])), 66.7);
  assert.equal(collectionRate(summarise([])), null);
});

test("refund rows count negatively in the per-method cash flow", () => {
  assert.equal(signedMinor({ kind: "refund", method: "cash", amount: 40, status: "recorded" }), -4000);
  assert.equal(signedMinor({ kind: "charge", method: "cash", amount: 40, status: "voided" }), 0);
});

const failed = checks.filter((c) => !c.ok);
console.log(`\nPayments: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
