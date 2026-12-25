#!/usr/bin/env node
/**
 * Unit tests for branch opening hours (src/lib/branch-hours-core.ts), including
 * overnight shifts, different time zones and the "closing in a few minutes" guard.
 */
import assert from "node:assert/strict";
import { canTakeTicket, isOvernight, localClock, openState } from "../src/lib/branch-hours-core.ts";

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

const normal = { openTime: "10:00", closeTime: "22:00", workingDays: [1, 2, 3, 4, 5, 6] };
const overnight = { openTime: "18:00", closeTime: "02:00", workingDays: [1, 2, 3, 4, 5] };

// 2026-12-24 is a Thursday (weekday 4).
const at = (iso) => new Date(iso);

test("reads the clock in the branch time zone", () => {
  const clock = localClock(at("2026-12-24T12:30:00Z"), "Africa/Cairo");
  assert.equal(clock.weekday, 4);
  assert.equal(clock.minutes, 14 * 60 + 30);
});

test("open in the middle of a normal day", () => {
  const state = openState(normal, at("2026-12-24T12:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, true);
  assert.equal(state.reason, "open");
});

test("closed before opening time", () => {
  const state = openState(normal, at("2026-12-24T06:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, false);
  assert.equal(state.reason, "before_opening");
});

test("closed after closing time", () => {
  const state = openState(normal, at("2026-12-24T21:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, false);
  assert.equal(state.reason, "after_closing");
});

test("closed on a non-working day", () => {
  // 2026-12-27 is a Sunday (weekday 7), the one day this branch does not work.
  const state = openState(normal, at("2026-12-27T12:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, false);
  assert.equal(state.reason, "closed_day");
});

test("overnight window is detected", () => {
  assert.equal(isOvernight(overnight), true);
  assert.equal(isOvernight(normal), false);
});

test("overnight branch is open late at night", () => {
  const state = openState(overnight, at("2026-12-24T21:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, true);
});

test("overnight branch is still open after midnight", () => {
  // 2026-12-24 23:30Z = 2026-12-25 01:30 Cairo: Friday morning, Thursday's shift.
  const state = openState(overnight, at("2026-12-24T23:30:00Z"), "Africa/Cairo");
  assert.equal(state.open, true);
  assert.equal(state.closesInMinutes, 30);
});

test("overnight branch closes after its closing time", () => {
  const state = openState(overnight, at("2026-12-25T01:00:00Z"), "Africa/Cairo");
  assert.equal(state.open, false);
  assert.equal(state.reason, "before_opening");
});

test("the same instant differs between branches in different zones", () => {
  const cairo = openState(normal, at("2026-12-24T08:30:00Z"), "Africa/Cairo");
  const dubai = openState(normal, at("2026-12-24T08:30:00Z"), "Asia/Dubai");
  assert.equal(cairo.open, true);
  assert.equal(dubai.open, true);
  // 08:30Z is 10:30 Cairo (open) and 12:30 Dubai (open), but closing times differ:
  assert.notEqual(cairo.closesInMinutes, dubai.closesInMinutes);
});

test("closing soon is flagged for the desk", () => {
  const state = openState(normal, at("2026-12-24T19:30:00Z"), "Africa/Cairo");
  assert.equal(state.open, true);
  assert.equal(state.closingSoon, true);
});

test("a walk-in is refused when the branch closes sooner than the service lasts", () => {
  const decision = canTakeTicket(normal, at("2026-12-24T19:40:00Z"), "Africa/Cairo", 60);
  assert.equal(decision.ok, false);
  assert.equal(decision.reason, "too_late_in_day");
});

test("a walk-in is accepted with enough time left", () => {
  const decision = canTakeTicket(normal, at("2026-12-24T12:00:00Z"), "Africa/Cairo", 30);
  assert.equal(decision.ok, true);
});

test("a walk-in is refused when the branch is closed", () => {
  const decision = canTakeTicket(normal, at("2026-12-24T06:00:00Z"), "Africa/Cairo", 30);
  assert.equal(decision.ok, false);
  assert.equal(decision.reason, "before_opening");
});

const failed = checks.filter((c) => !c.ok);
console.log(`\nBranch hours: ${checks.length - failed.length}/${checks.length} checks passed.`);
if (failed.length > 0) process.exit(1);
