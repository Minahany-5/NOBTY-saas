#!/usr/bin/env node
/**
 * Unit tests for the subscription lifecycle (src/lib/subscription-core.ts).
 * The promise under test: expiry restricts new business, never destroys data.
 */
import assert from "node:assert/strict";
import {
  GRACE_DAYS,
  checkLimit,
  nextPeriodEnd,
  periodAmount,
  reconcileStatus,
  subscriptionState,
} from "../src/lib/subscription-core.ts";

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

const now = new Date("2026-12-24T12:00:00Z");
const days = (n) => new Date(now.getTime() + n * 24 * 60 * 60 * 1000);

test("a missing subscription never locks the business out", () => {
  const state = subscriptionState(null, now);
  assert.equal(state.allowsNewBusiness, true);
  assert.equal(state.phase, "trial");
});

test("an active subscription inside its period allows everything", () => {
  const state = subscriptionState({ status: "active", currentPeriodEnd: days(20) }, now);
  assert.equal(state.phase, "paid");
  assert.equal(state.allowsNewBusiness, true);
  assert.equal(state.allowsReadAccess, true);
  assert.equal(state.notice, "none");
});

test("the trial warns in its last days", () => {
  const state = subscriptionState({ status: "trialing", currentPeriodEnd: days(2) }, now);
  assert.equal(state.phase, "trial");
  assert.equal(state.notice, "trial_ending");
  assert.equal(state.allowsNewBusiness, true);
});

test("an ended period enters a grace window instead of cutting the business off", () => {
  const state = subscriptionState({ status: "active", currentPeriodEnd: days(-1) }, now);
  assert.equal(state.phase, "grace");
  assert.equal(state.allowsNewBusiness, true);
  assert.equal(state.notice, "grace");
  assert.ok(state.daysLeft >= GRACE_DAYS - 1);
});

test("after the grace window new business is refused, data stays readable", () => {
  const state = subscriptionState({ status: "active", currentPeriodEnd: days(-(GRACE_DAYS + 1)) }, now);
  assert.equal(state.phase, "expired");
  assert.equal(state.allowsNewBusiness, false);
  assert.equal(state.allowsReadAccess, true);
});

test("a cancelled subscription keeps the paid-for period", () => {
  const state = subscriptionState({ status: "cancelled", currentPeriodEnd: days(10) }, now);
  assert.equal(state.phase, "paid");
  assert.equal(state.allowsNewBusiness, true);
  assert.equal(state.allowsReadAccess, true);
});

test("a cancelled subscription ends silently when the period runs out", () => {
  const state = subscriptionState({ status: "cancelled", currentPeriodEnd: days(-1) }, now);
  assert.equal(state.phase, "expired");
  assert.equal(state.allowsNewBusiness, false);
});

test("the nightly reconciliation only ever moves status, never deletes", () => {
  assert.equal(reconcileStatus({ status: "active", currentPeriodEnd: days(5) }, now), "active");
  assert.equal(reconcileStatus({ status: "active", currentPeriodEnd: days(-2) }, now), "past_due");
  assert.equal(reconcileStatus({ status: "trialing", currentPeriodEnd: days(-2) }, now), "past_due");
  assert.equal(reconcileStatus({ status: "cancelled", currentPeriodEnd: days(-2) }, now), "cancelled");
  assert.equal(reconcileStatus(null, now), null);
});

test("an unknown stored status is treated as payment due, not as active", () => {
  const state = subscriptionState({ status: "something_else", currentPeriodEnd: days(-30) }, now);
  assert.equal(state.phase, "expired");
  assert.equal(state.allowsNewBusiness, false);
});

test("branch limit refuses one more branch at the cap", () => {
  assert.deepEqual(checkLimit({ maxBranches: 2, maxStaff: 5 }, "branch", 1), { ok: true });
  const refused = checkLimit({ maxBranches: 2, maxStaff: 5 }, "branch", 2);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "branch_limit");
});

test("staff limit and unknown plan behave", () => {
  assert.equal(checkLimit({ maxBranches: 1, maxStaff: 3 }, "staff", 3).ok, false);
  assert.equal(checkLimit(null, "staff", 99).ok, true);
});

test("renewal extends from the current period, not from today", () => {
  const end = nextPeriodEnd(new Date("2026-12-31T00:00:00Z"), "monthly");
  assert.equal(end.toISOString(), "2027-01-31T00:00:00.000Z");
  const yearly = nextPeriodEnd(new Date("2026-12-31T00:00:00Z"), "yearly");
  assert.equal(yearly.toISOString(), "2027-12-31T00:00:00.000Z");
});

test("period amount rounds to the currency unit", () => {
  assert.equal(periodAmount({ priceMonthly: "199.005", priceYearly: "1990" }, "monthly"), 199.01);
  assert.equal(periodAmount({ priceMonthly: "199", priceYearly: "1990" }, "yearly"), 1990);
});

const failed = checks.filter((c) => !c.ok);
console.log(`\nSubscription lifecycle: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
