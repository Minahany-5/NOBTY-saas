/**
 * Queue lifecycle rules, as pure functions.
 *
 * Everything an operator can do to a ticket is decided here first, so the same
 * decision can be unit tested without a database, and the action layer only has
 * to apply it atomically. If a rule is wrong, it is wrong in one place.
 */

export const QUEUE_STATUSES = ["waiting", "called", "serving", "done", "no_show", "cancelled"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

/** A ticket that still occupies the line. */
export const OPEN_STATUSES: readonly QueueStatus[] = ["waiting", "called", "serving"];

/** A ticket nobody will serve any more. */
export const CLOSED_STATUSES: readonly QueueStatus[] = ["done", "no_show", "cancelled"];

export const QUEUE_ACTIONS = [
  "call",
  "recall",
  "start",
  "complete",
  "no_show",
  "cancel",
  "reopen",
  "transfer",
  "change_service",
  "assign_staff",
] as const;
export type QueueAction = (typeof QUEUE_ACTIONS)[number];

export function isOpenStatus(status: string): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

export function isClosedStatus(status: string): boolean {
  return (CLOSED_STATUSES as readonly string[]).includes(status);
}

/** Minutes after closing a ticket during which a mistake may be undone. */
export const CORRECTION_WINDOW_MINUTES = 20;

/** How many times a customer may be called before it counts as "not coming". */
export const MAX_CALLS_BEFORE_MISSED = 3;

/**
 * Which statuses an action may be applied to, and what the ticket becomes.
 * `null` means the action does not change the status of this ticket (it edits
 * an attribute, or it creates a new ticket).
 */
const TRANSITIONS: Record<QueueAction, Partial<Record<QueueStatus, QueueStatus | null>>> = {
  // Calling only makes sense for someone still waiting.
  call: { waiting: "called" },
  // Calling again is a reminder for the same person, not a new turn.
  recall: { called: "called", serving: "serving" },
  // Service starts from "called" or, when the desk skipped the call, from waiting.
  start: { called: "serving", waiting: "serving" },
  // Completing from "called" is allowed: some staff never press Start.
  complete: { serving: "done", called: "done" },
  no_show: { waiting: "no_show", called: "no_show", serving: "no_show" },
  cancel: { waiting: "cancelled", called: "cancelled", serving: "cancelled" },
  reopen: { done: "serving", no_show: "waiting", cancelled: "waiting" },
  transfer: { waiting: null, called: null, serving: null },
  change_service: { waiting: null, called: null },
  assign_staff: { waiting: null, called: null, serving: null },
};

export type TransitionIssue =
  | "invalid_action"
  | "stale" // the ticket moved on since the screen was rendered
  | "closed_ticket" // action needs an open ticket
  | "correction_window" // reopening long after closing
  | "unknown_status";

export type TransitionDecision =
  | { ok: true; status: QueueStatus | null; action: QueueAction }
  | { ok: false; code: TransitionIssue; from: string; action: QueueAction };

/**
 * Decide whether `action` applies to a ticket currently in `from`.
 *
 * `expected` is what the operator saw on screen. When it is given and does not
 * match the stored status, the answer is `stale`: the caller must refresh instead
 * of acting on a ticket somebody else already moved. This is what stops two
 * employees from completing the same customer, or completing a ticket that a
 * colleague cancelled a second earlier.
 */
export function decideTransition(
  action: QueueAction,
  from: string,
  options: { expected?: string | null } = {},
): TransitionDecision {
  const status = from as QueueStatus;
  if (!QUEUE_STATUSES.includes(status)) return { ok: false, code: "unknown_status", from, action };
  if (options.expected && options.expected !== from) return { ok: false, code: "stale", from, action };

  const map = TRANSITIONS[action];
  if (!map || !(status in map)) {
    // Distinguish "this ticket is finished" from "that action never fits here".
    const code: TransitionIssue = isClosedStatus(from) && action !== "reopen" ? "closed_ticket" : "invalid_action";
    return { ok: false, code, from, action };
  }
  return { ok: true, status: map[status] ?? null, action };
}

/** A closed ticket may only be reopened inside the correction window. */
export function canReopen(
  closedAt: Date | null,
  now: Date,
  windowMinutes: number = CORRECTION_WINDOW_MINUTES,
): boolean {
  if (!closedAt) return true;
  const age = (now.getTime() - closedAt.getTime()) / 60_000;
  return age <= windowMinutes;
}

export type CandidateTicket = {
  id: string;
  customerId: string;
  status: string;
  joinedAt: Date;
};

/**
 * The ticket a returning customer already holds, if any.
 *
 * Used when the same phone joins twice — a double tap, a reload, a customer who
 * closed the browser. Joining again returns the ticket they already have instead
 * of creating a duplicate that would double-count revenue later.
 */
export function findOpenTicket(candidates: CandidateTicket[], customerId: string): CandidateTicket | null {
  const mine = candidates
    .filter((ticket) => ticket.customerId === customerId && isOpenStatus(ticket.status))
    .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime());
  return mine[0] ?? null;
}

/** Should the customer be treated as a no-show after this many calls? */
export function missedAfterCalls(callCount: number): boolean {
  return callCount >= MAX_CALLS_BEFORE_MISSED;
}

export type WaitPresentation = { minMinutes: number; maxMinutes: number; exact: boolean };

/**
 * What the customer is told. A single number is a promise; a range is honest.
 * Inside a quiet line with no bookings in the way, a single figure is fine.
 * Once the queue is long or a booking is due, the figure is a range, because
 * one long service or one late customer moves everything behind it.
 */
export function presentWait(
  minutes: number,
  context: { uncertain: boolean; waiting?: number },
): WaitPresentation {
  const base = Math.max(0, Math.round(minutes));
  const uncertain = context.uncertain || (context.waiting ?? 0) >= 4;
  if (!uncertain) return { minMinutes: base, maxMinutes: base, exact: true };
  const spread = Math.max(5, Math.round(base * 0.4));
  return { minMinutes: Math.max(0, base - spread), maxMinutes: base + spread, exact: false };
}

export type BranchCloseDecision =
  | { ok: true; action: "close" | "close_and_requeue" }
  | { ok: false; code: "customers_waiting"; waiting: number };

/**
 * Closing a branch with a line outside is not an error by itself — the manager
 * decides. Without `force` the decision refuses and says how many people are
 * still waiting, so the UI can ask for the explicit confirmation.
 */
export function decideBranchClose(waiting: number, force: boolean): BranchCloseDecision {
  if (waiting <= 0) return { ok: true, action: "close" };
  if (force) return { ok: true, action: "close_and_requeue" };
  return { ok: false, code: "customers_waiting", waiting };
}

/** Reasons recorded on a queue event, kept short and stable for reporting. */
export const QUEUE_REASONS = [
  "customer_arrived_late",
  "customer_left",
  "wrong_service",
  "wrong_branch",
  "staff_unavailable",
  "branch_closed",
  "mistake",
  "other",
] as const;
export type QueueReason = (typeof QUEUE_REASONS)[number];
