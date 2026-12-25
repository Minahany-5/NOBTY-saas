/**
 * Branch opening hours, as pure functions.
 *
 * Branches are configured with two clock strings (`openTime`, `closeTime`) and a
 * list of ISO weekdays (1 = Monday … 7 = Sunday). A closing time earlier than the
 * opening time means the branch runs overnight into the next day — a hairdresser
 * open 18:00–02:00 must not be treated as "closed all night".
 *
 * Time zone handling is explicit: the caller passes the branch's own zone, and the
 * clock is read in that zone, so a branch in Cairo and one in Dubai behave
 * differently even though the server runs in UTC.
 */

export type BranchHours = {
  openTime: string;
  closeTime: string;
  workingDays: number[];
};

export const CLOSING_SOON_MINUTES = 45;

export function minutesOfClock(value: string): number {
  const [hours, minutes] = value.split(":").map((part) => Number(part));
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return Math.max(0, Math.min(23, hours)) * 60 + Math.max(0, Math.min(59, minutes));
}

/** True when the window crosses midnight. */
export function isOvernight(hours: BranchHours): boolean {
  return minutesOfClock(hours.closeTime) <= minutesOfClock(hours.openTime);
}

type Clock = { minutes: number; weekday: number };

/** Local clock of `at` in `timeZone`, as minutes since midnight and ISO weekday. */
export function localClock(at: Date, timeZone: string): Clock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const index = names.indexOf(get("weekday"));
  return { minutes: hour * 60 + minute, weekday: index + 1 };
}

export type OpenState = {
  open: boolean;
  /** Minutes until closing, when open. */
  closesInMinutes: number | null;
  /** Closing soon enough that handing out a ticket is a bad idea. */
  closingSoon: boolean;
  reason: "open" | "closed_day" | "before_opening" | "after_closing";
};

/**
 * Is the branch serving at this instant?
 *
 * Overnight windows are evaluated against the day the shift *started*: at 01:00 on
 * Tuesday, a 18:00–02:00 branch is still Monday night's shift, so Monday has to be
 * a working day for it to be open.
 */
export function openState(hours: BranchHours, at: Date, timeZone: string): OpenState {
  const clock = localClock(at, timeZone);
  const open = minutesOfClock(hours.openTime);
  const close = minutesOfClock(hours.closeTime);
  const overnight = isOvernight(hours);
  const minutes = clock.minutes;

  const working = new Set(hours.workingDays);

  if (!overnight) {
    if (!working.has(clock.weekday)) return { open: false, closesInMinutes: null, closingSoon: false, reason: "closed_day" };
    if (minutes < open) return { open: false, closesInMinutes: null, closingSoon: false, reason: "before_opening" };
    if (minutes >= close) return { open: false, closesInMinutes: null, closingSoon: false, reason: "after_closing" };
    const closesIn = close - minutes;
    return { open: true, closesInMinutes: closesIn, closingSoon: closesIn <= CLOSING_SOON_MINUTES, reason: "open" };
  }

  // Overnight: after opening keeps the same weekday; before closing belongs to the
  // previous day's shift.
  if (minutes >= open) {
    if (!working.has(clock.weekday)) return { open: false, closesInMinutes: null, closingSoon: false, reason: "closed_day" };
    const closesIn = 24 * 60 - minutes + close;
    return { open: true, closesInMinutes: closesIn, closingSoon: closesIn <= CLOSING_SOON_MINUTES, reason: "open" };
  }
  if (minutes < close) {
    const previous = clock.weekday === 1 ? 7 : clock.weekday - 1;
    if (!working.has(previous)) return { open: false, closesInMinutes: null, closingSoon: false, reason: "closed_day" };
    const closesIn = close - minutes;
    return { open: true, closesInMinutes: closesIn, closingSoon: closesIn <= CLOSING_SOON_MINUTES, reason: "open" };
  }
  return { open: false, closesInMinutes: null, closingSoon: false, reason: "before_opening" };
}

/**
 * May a new walk-in take a ticket right now?
 * Refused when closed, and refused when the branch closes sooner than the service
 * would take — a ticket handed out five minutes before closing is a broken promise.
 */
export function canTakeTicket(
  hours: BranchHours,
  at: Date,
  timeZone: string,
  serviceMinutes = 0,
): { ok: boolean; reason: OpenState["reason"] | "too_late_in_day"; closesInMinutes: number | null } {
  const state = openState(hours, at, timeZone);
  if (!state.open) return { ok: false, reason: state.reason, closesInMinutes: null };
  if (state.closesInMinutes !== null && state.closesInMinutes < Math.max(10, serviceMinutes)) {
    return { ok: false, reason: "too_late_in_day", closesInMinutes: state.closesInMinutes };
  }
  return { ok: true, reason: state.reason, closesInMinutes: state.closesInMinutes };
}
