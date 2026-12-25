#!/usr/bin/env node
/**
 * Unit tests for the money ledger arithmetic (src/lib/payments-core.ts).
 *
 * The important property is that the same numbers come out of the bill list, the
 * report KPIs and the CSV: they are all derived from the per-bill grouping below.
 */
import assert from "node:assert/strict";
import {
  balance,
  billTotals,
  collectionRate,
  reconcileDrawer,
  signedMinor,
  splitPayment,
  summarise,
  summariseBills,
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

const charge = (amount, extra = {}) => ({
  kind: "charge",
  method: "cash",
  amount,
  expectedAmount: amount,
  status: "recorded",
  ...extra,
});

test("a single cash charge is collected and expected", () => {
  const summary = summarise([charge(150)]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.expected, 150);
  assert.equal(summary.variance, 0);
  assert.equal(summary.outstanding, 0);
  assert.equal(summary.settledBills, 1);
});

test("two visits add up exactly, with no floating point drift", () => {
  const summary = summarise([charge(0.1), charge(0.2)]);
  assert.equal(summary.collected, 0.3);
  assert.equal(summary.expected, 0.3);
});

test("a partial payment leaves an outstanding balance", () => {
  const summary = summarise([
    { kind: "charge", method: "cash", amount: 100, expectedAmount: 150, status: "recorded", billId: "b1" },
  ]);
  assert.equal(summary.collected, 100);
  assert.equal(summary.expected, 150);
  assert.equal(summary.outstanding, 50);
  assert.equal(summary.settledBills, 0);
  assert.equal(collectionRate(summary), 66.7);
});

test("a split payment counts the quote once and settles the bill", () => {
  const rows = [
    { kind: "charge", method: "cash", amount: 80, expectedAmount: 150, status: "recorded", billId: "b1" },
    { kind: "charge", method: "card", amount: 70, expectedAmount: 150, status: "recorded", billId: "b1" },
  ];
  const summary = summarise(rows);
  assert.equal(summary.expected, 150, "the quote must not be counted twice");
  assert.equal(summary.collected, 150);
  assert.equal(summary.outstanding, 0);
  assert.deepEqual(summary.byMethod, { cash: 80, card: 70 });
  assert.equal(summary.settledBills, 1);
});

test("a discount lowers what is owed, so the bill is settled at the lower amount", () => {
  const rows = [
    { kind: "adjustment", method: "other", amount: 20, status: "recorded", billId: "b1" },
    { kind: "charge", method: "cash", amount: 130, expectedAmount: 150, status: "recorded", billId: "b1" },
  ];
  const summary = summarise(rows);
  assert.equal(summary.quoted, 150);
  assert.equal(summary.discounts, 20);
  assert.equal(summary.expected, 130);
  assert.equal(summary.collected, 130);
  assert.equal(summary.outstanding, 0);
  assert.equal(summary.settledBills, 1);
});

test("a discount that is not accompanied by money leaves the discounted amount owed", () => {
  const summary = summarise(
    [{ kind: "adjustment", method: "other", amount: 20, status: "recorded", billId: "b1" }],
    [{ billId: "b1", quoted: 150 }],
  );
  assert.equal(summary.expected, 130);
  assert.equal(summary.collected, 0);
  assert.equal(summary.outstanding, 130);
});

test("an extra charge raises what is owed", () => {
  const rows = [
    { kind: "surcharge", method: "other", amount: 30, status: "recorded", billId: "b1" },
    { kind: "charge", method: "cash", amount: 180, expectedAmount: 150, status: "recorded", billId: "b1" },
  ];
  const summary = summarise(rows);
  assert.equal(summary.surcharges, 30);
  assert.equal(summary.expected, 180);
  assert.equal(summary.collected, 180);
  assert.equal(summary.outstanding, 0);
});

test("a refund returns money without creating revenue", () => {
  const summary = summarise([
    { kind: "charge", method: "cash", amount: 150, expectedAmount: 150, status: "recorded", billId: "b1" },
    { kind: "refund", method: "cash", amount: 150, status: "recorded", billId: "b1" },
  ]);
  assert.equal(summary.charged ?? summary.charges, 150);
  assert.equal(summary.refunded, 150);
  assert.equal(summary.collected, 0);
  // The fee was waived in money but not in expectation: waiving it as well is a
  // separate discount row, which is exactly the audit trail a manager needs.
  assert.equal(summary.expected, 150);
  assert.equal(summary.outstanding, 150);
});

test("a partial refund nets against what was collected", () => {
  const summary = summarise([
    { kind: "charge", method: "card", amount: 200, expectedAmount: 200, status: "recorded", billId: "b1" },
    { kind: "refund", method: "card", amount: 50, status: "recorded", billId: "b1" },
  ]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.refunded, 50);
  assert.equal(summary.outstanding, 50);
});

test("a voided row is ignored but still counted as present", () => {
  const summary = summarise([
    { kind: "charge", method: "cash", amount: 150, expectedAmount: 150, status: "recorded", billId: "b1" },
    { kind: "charge", method: "cash", amount: 150, expectedAmount: 150, status: "voided", billId: "b1" },
  ]);
  assert.equal(summary.collected, 150);
  assert.equal(summary.rows, 1);
  assert.equal(summary.outstanding, 0);
});

test("cash, card and refunds are reported per method; discounts are not cash", () => {
  const summary = summarise([
    { kind: "charge", method: "cash", amount: 80, expectedAmount: 80, status: "recorded", billId: "b1" },
    { kind: "charge", method: "card", amount: 70, expectedAmount: 70, status: "recorded", billId: "b2" },
    { kind: "refund", method: "cash", amount: 20, status: "recorded", billId: "b1" },
    { kind: "adjustment", method: "cash", amount: 10, status: "recorded", billId: "b2" },
  ]);
  assert.deepEqual(summary.byMethod, { cash: 60, card: 70 });
});

test("a served visit with no ledger row still owes its quote", () => {
  const summary = summarise([], [
    { billId: "b1", quoted: 150 },
    { billId: "b2", quoted: 90 },
  ]);
  assert.equal(summary.expected, 240);
  assert.equal(summary.collected, 0);
  assert.equal(summary.outstanding, 240);
  assert.equal(summary.bills, 2);
  assert.equal(summary.rows, 0);
});

test("legacy rows without a quote are treated as quoted at what was received", () => {
  const summary = summarise([{ kind: "charge", method: "cash", amount: 120, status: "recorded", billId: "old" }]);
  assert.equal(summary.expected, 120);
  assert.equal(summary.outstanding, 0);
  assert.equal(summary.variance, 0);
});

test("bills are listed with the largest debt first", () => {
  const bills = summariseBills(
    [{ kind: "charge", method: "cash", amount: 10, expectedAmount: 100, status: "recorded", billId: "small" }],
    [{ billId: "big", quoted: 300 }],
  );
  assert.equal(bills[0].billId, "big");
  assert.equal(bills[0].due, 300);
  assert.equal(bills[1].due, 90);
});

test("bill totals for one bill ignore the other bills", () => {
  const rows = [
    { kind: "charge", method: "cash", amount: 100, expectedAmount: 150, status: "recorded", billId: "b1" },
    { kind: "charge", method: "cash", amount: 500, expectedAmount: 500, status: "recorded", billId: "b2" },
  ];
  const totals = billTotals(rows, "b1");
  assert.equal(totals.due, 50);
  assert.equal(totals.received, 100);
  assert.equal(billTotals(rows, "missing").settled, true);
});

test("a split must add up exactly", () => {
  const decision = splitPayment(150, [
    { method: "cash", amount: 80 },
    { method: "card", amount: 70 },
  ]);
  assert.equal(decision.ok, true);
  assert.equal(decision.parts.length, 2);
  assert.equal(decision.sum, 150);
});

test("a split that does not add up is refused", () => {
  const decision = splitPayment(150, [{ method: "cash", amount: 100 }]);
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "mismatch");
});

test("an empty or negative split is refused", () => {
  assert.equal(splitPayment(100, []).ok, false);
  assert.equal(splitPayment(100, [{ method: "cash", amount: 0 }]).ok, false);
  assert.equal(splitPayment(100, [{ method: "cash", amount: -10 }]).ok, false);
});

test("balance reports what is due and what is overpaid", () => {
  assert.deepEqual(balance(150, 100), { due: 50, overpaid: 0, settled: false });
  assert.deepEqual(balance(150, 150), { due: 0, overpaid: 0, settled: true });
  assert.deepEqual(balance(150, 200), { due: 0, overpaid: 50, settled: false });
});

test("the drawer compares counted cash with the ledger's cash only", () => {
  const ledger = [
    { kind: "charge", method: "cash", amount: 100, expectedAmount: 100, status: "recorded", billId: "b1" },
    { kind: "charge", method: "card", amount: 50, expectedAmount: 50, status: "recorded", billId: "b2" },
    { kind: "adjustment", method: "cash", amount: 10, status: "recorded", billId: "b2" },
  ];
  const result = reconcileDrawer(ledger, 100);
  assert.equal(result.expectedCash, 100);
  assert.equal(result.difference, 0);
  assert.equal(result.balanced, true);
});

test("a short drawer shows a negative difference", () => {
  const result = reconcileDrawer([charge(100, { method: "cash", billId: "b1" })], 90);
  assert.equal(result.difference, -10);
  assert.equal(result.balanced, false);
});

test("collection rate is null when nothing was quoted", () => {
  assert.equal(collectionRate(summarise([])), null);
});

test("signed cash effect: charges add, refunds subtract, adjustments do nothing", () => {
  assert.equal(signedMinor({ kind: "refund", method: "cash", amount: 40, status: "recorded" }), -4000);
  assert.equal(signedMinor({ kind: "charge", method: "cash", amount: 40, status: "voided" }), 0);
  assert.equal(signedMinor({ kind: "adjustment", method: "cash", amount: 40, status: "recorded" }), 0);
  assert.equal(signedMinor({ kind: "surcharge", method: "cash", amount: 40, status: "recorded" }), 0);
});

const failed = checks.filter((check) => !check.ok).length;
console.log(`\nPayments: ${checks.length - failed}/${checks.length} checks passed.`);
process.exit(failed === 0 ? 0 : 1);
