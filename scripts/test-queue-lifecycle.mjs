#!/usr/bin/env node
/**
 * Unit tests for the queue lifecycle rules (src/lib/queue-lifecycle-core.ts).
 *
 *   node scripts/test-queue-lifecycle.mjs
 *
 * No database, no network: the rules that decide what happens to a ticket are
 * pure, so they are tested directly.
 */
import assert from "node:assert/strict";
import {
  CORRECTION_WINDOW_MINUTES,
  MAX_CALLS_BEFORE_MISSED,
  decideBranchClose,
  decideTransition,
  findOpenTicket,
  isClosedStatus,
  isOpenStatus,
  missedAfterCalls,
  presentWait,
  canReopen,
} from "../src/lib/queue-lifecycle-core.ts";

const checks = [];
const test = (name, run) => {
  try {
    run();
    checks.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    checks.push({ name, ok: false, error });
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
};

test("waiting ticket can be called", () => {
  const decision = decideTransition("call", "waiting");
  assert.equal(decision.ok, true);
  assert.equal(decision.status, "called");
});

test("a called ticket cannot be called again as if it were next", () => {
  const decision = decideTransition("call", "called");
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "invalid_action");
});

test("two employees completing the same ticket: the second is stale", () => {
  const first = decideTransition("complete", "serving", { expected: "serving" });
  const second = decideTransition("complete", "done", { expected: "serving" });
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.code, "stale");
});

test("a cancelled ticket cannot be completed", () => {
  const decision = decideTransition("complete", "cancelled");
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "closed_ticket");
});

test("service can start straight from waiting when the call was skipped", () => {
  const decision = decideTransition("start", "waiting");
  assert.equal(decision.ok, true);
  assert.equal(decision.status, "serving");
});

test("completing from called is allowed (staff that never press Start)", () => {
  const decision = decideTransition("complete", "called");
  assert.equal(decision.ok, true);
  assert.equal(decision.status, "done");
});

test("an open ticket can be transferred or re-priced without changing status", () => {
  for (const action of ["transfer", "change_service", "assign_staff"]) {
    const decision = decideTransition(action, "waiting");
    assert.equal(decision.ok, true, action);
    assert.equal(decision.status, null, action);
  }
});

test("a finished ticket cannot change service or be transferred", () => {
  assert.equal(decideTransition("change_service", "done").ok, false);
  assert.equal(decideTransition("transfer", "done").ok, false);
});

test("reopening inside the correction window is allowed", () => {
  const closedAt = new Date("2026-12-24T10:00:00Z");
  const now = new Date(closedAt.getTime() + 5 * 60_000);
  assert.equal(canReopen(closedAt, now), true);
  assert.equal(decideTransition("reopen", "done").status, "serving");
});

test("reopening after the correction window is refused", () => {
  const closedAt = new Date("2026-12-24T10:00:00Z");
  const now = new Date(closedAt.getTime() + (CORRECTION_WINDOW_MINUTES + 1) * 60_000);
  assert.equal(canReopen(closedAt, now), false);
});

test("no-show reopened goes back to waiting, not to serving", () => {
  assert.equal(decideTransition("reopen", "no_show").status, "waiting");
  assert.equal(decideTransition("reopen", "cancelled").status, "waiting");
});

test("an unknown status is rejected instead of guessed", () => {
  const decision = decideTransition("complete", "archived");
  assert.equal(decision.ok, false);
  assert.equal(decision.code, "unknown_status");
});

test("open and closed status sets do not overlap", () => {
  assert.equal(isOpenStatus("waiting"), true);
  assert.equal(isOpenStatus("done"), false);
  assert.equal(isClosedStatus("done"), true);
  assert.equal(isClosedStatus("serving"), false);
});

test("a customer who joins twice keeps one ticket", () => {
  const joined = new Date("2026-12-24T10:00:00Z");
  const existing = findOpenTicket(
    [
      { id: "a", customerId: "c1", status: "done", joinedAt: joined },
      { id: "b", customerId: "c1", status: "waiting", joinedAt: joined },
      { id: "c", customerId: "c2", status: "waiting", joinedAt: joined },
    ],
    "c1",
  );
  assert.equal(existing?.id, "b");
});

test("a customer whose only ticket is closed may join again", () => {
  const existing = findOpenTicket(
    [{ id: "a", customerId: "c1", status: "done", joinedAt: new Date() }],
    "c1",
  );
  assert.equal(existing, null);
});

test("calling three times marks the customer as missed", () => {
  assert.equal(missedAfterCalls(0), false);
  assert.equal(missedAfterCalls(MAX_CALLS_BEFORE_MISSED - 1), false);
  assert.equal(missedAfterCalls(MAX_CALLS_BEFORE_MISSED), true);
});

test("a quiet queue gets a single honest number", () => {
  const range = presentWait(12, { uncertain: false, waiting: 1 });
  assert.deepEqual(range, { minMinutes: 12, maxMinutes: 12, exact: true });
});

test("a booking in the way turns the estimate into a range", () => {
  const range = presentWait(50, { uncertain: true, waiting: 2 });
  assert.equal(range.exact, false);
  assert.ok(range.minMinutes < 50 && 50 < range.maxMinutes);
});

test("a long line is always a range, even without bookings", () => {
  const range = presentWait(40, { uncertain: false, waiting: 6 });
  assert.equal(range.exact, false);
});

test("a range never goes below zero", () => {
  const range = presentWait(3, { uncertain: true });
  assert.equal(range.minMinutes, 0);
});

test("closing a branch with customers waiting needs explicit confirmation", () => {
  const refused = decideBranchClose(3, false);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "customers_waiting");
  assert.equal(refused.waiting, 3);
  const forced = decideBranchClose(3, true);
  assert.equal(forced.ok, true);
  assert.equal(forced.action, "close_and_requeue");
});

test("closing an empty branch is immediate", () => {
  assert.deepEqual(decideBranchClose(0, false), { ok: true, action: "close" });
});

const failed = checks.filter((c) => !c.ok);
console.log(`\nQueue lifecycle: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
