#!/usr/bin/env node
/**
 * Unit tests for the walk-in wait estimator (`src/lib/queue-estimate-core.ts`).
 *
 * The queue used to promise `people ahead × 12 minutes`, ignoring the calendar.
 * These cases pin the behaviour that replaced it: booked customers keep their
 * slot, and a walk-in whose turn would land inside a booking is pushed to the
 * end of that booking instead of being double-booked onto the same chair.
 *
 * Run: npm run test:queue
 */
import { estimateQueueStart, DEFAULT_SERVICE_MINUTES } from "../src/lib/queue-estimate-core.ts";

const NOW = new Date("2026-12-24T15:00:00.000Z");
const at = (minutes) => new Date(NOW.getTime() + minutes * 60_000);

let checks = 0;
const failures = [];

function check(label, actual, expected) {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures.push(`${label}\n    expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  else process.stdout.write(`PASS  ${label}\n`);
}

const mk = (minutes) => ({ staffId: null, durationMinutes: minutes });

// 1. Empty shop: never promise "right now" — there is always admin time.
check(
  "empty queue gives the minimum wait",
  estimateQueueStart({ now: NOW, waitingAhead: [], bookings: [] }).waitMinutes,
  5,
);

// 2. Two people ahead, no bookings: two service slots.
check(
  "two people ahead, no bookings",
  estimateQueueStart({ now: NOW, waitingAhead: [mk(12), mk(12)], bookings: [] }).waitMinutes,
  24,
);

// 3. Jobs larger than the default are respected.
check(
  "longer service ahead extends the wait",
  estimateQueueStart({ now: NOW, serviceMinutes: 30, waitingAhead: [mk(45)], bookings: [] }).waitMinutes,
  45,
);

// 4. A booking that ends before the walk-in's window does not move anything.
check(
  "earlier booking does not block",
  estimateQueueStart({
    now: NOW,
    waitingAhead: [mk(12)],
    bookings: [{ staffId: null, startsAt: at(60), endsAt: at(90) }],
  }).waitMinutes,
  12,
);

// 5. This is the reported scenario: the walk-in's turn lands exactly on a
//    booking, so the booking is served first and the walk-in waits for it.
const collision = estimateQueueStart({
  now: NOW,
  waitingAhead: [mk(12), mk(12)],
  bookings: [{ staffId: null, startsAt: at(20), endsAt: at(50) }],
});
check("walk-in colliding with a booking is pushed past it", collision.waitMinutes, 50);
check("collision is reported to the UI", collision.delayedByBooking, true);
check("the blocking booking is identified", collision.blockingBookingAt?.toISOString(), at(20).toISOString());

// 6. Two bookings back to back: the walk-in goes after the second one.
check(
  "chained bookings are handled",
  estimateQueueStart({
    now: NOW,
    waitingAhead: [],
    bookings: [
      { staffId: null, startsAt: at(0), endsAt: at(30) },
      { staffId: null, startsAt: at(30), endsAt: at(60) },
    ],
  }).waitMinutes,
  60,
);

// 7. A booking for a different member of staff must not delay someone who asked
//    for a specific barber (and vice versa).
check(
  "another staff member's booking does not block",
  estimateQueueStart({
    now: NOW,
    staffId: "staff-a",
    waitingAhead: [{ staffId: "staff-a", durationMinutes: 12 }],
    bookings: [{ staffId: "staff-b", startsAt: at(10), endsAt: at(40) }],
  }).waitMinutes,
  12,
);

check(
  "own staff's booking blocks",
  estimateQueueStart({
    now: NOW,
    staffId: "staff-a",
    waitingAhead: [],
    bookings: [{ staffId: "staff-a", startsAt: at(5), endsAt: at(35) }],
  }).waitMinutes,
  35,
);

// 8. Pooled chairs: two active staff halve the queue for walk-ins without a preference.
check(
  "two chairs halve the queue",
  estimateQueueStart({ now: NOW, waitingAhead: [mk(12), mk(12)], bookings: [], activeStaff: 2 }).waitMinutes,
  12,
);

// 9. A booking already in progress still holds the chair.
check(
  "booking in progress holds the chair",
  estimateQueueStart({
    now: NOW,
    waitingAhead: [],
    bookings: [{ staffId: null, startsAt: at(-10), endsAt: at(20) }],
  }).waitMinutes,
  20,
);

// 10. The estimate never goes backwards for a ticket that is next in line.
check(
  "next in line still waits for the running booking",
  estimateQueueStart({
    now: NOW,
    waitingAhead: [],
    serviceMinutes: DEFAULT_SERVICE_MINUTES,
    bookings: [{ staffId: null, startsAt: at(-2), endsAt: at(8) }],
  }).waitMinutes,
  8,
);

if (failures.length > 0) {
  console.error(`\n${failures.length} of ${checks} queue-estimate check(s) failed:\n`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}

console.log(`\nQueue estimator: ${checks} checks passed.`);
