/**
 * Subscription lifecycle, as pure functions.
 *
 * The rule the business asked for: **expiry must never delete data or destroy
 * future appointments.** So expiry here only changes what the platform *allows*
 * (new bookings, new walk-in tickets, new staff and branches); it never touches
 * rows. Data loss is a separate, explicit offboarding action.
 *
 * States, in order:
 *
 *   trialing ──(trial ends)──▶ active ──(period ends)──▶ past_due ──(grace ends)──▶ expired
 *        └──────────────────────┴──(payment approved)──────────────────────────────┘
 *
 * `cancelled` is terminal for billing, but the business keeps read access until the
 * period it already paid for runs out.
 */

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "cancelled";

export type SubscriptionLike = {
  status: string;
  currentPeriodEnd: Date;
};

/** Days a business keeps working while a renewal is being sorted out. */
export const GRACE_DAYS = 7;

export type SubscriptionState = {
  status: SubscriptionStatus;
  /** What the platform allows right now. */
  phase: "trial" | "paid" | "grace" | "expired";
  daysLeft: number;
  /** New bookings and new walk-in tickets. */
  allowsNewBusiness: boolean;
  /** Existing appointments, queue and reports stay readable either way. */
  allowsReadAccess: boolean;
  /** Shown to the owner, and to staff as a banner. */
  notice: "none" | "trial_ending" | "payment_due" | "grace" | "expired";
};

const DAY = 24 * 60 * 60 * 1000;

function daysBetween(from: Date, to: Date): number {
  return Math.ceil((to.getTime() - from.getTime()) / DAY);
}

/**
 * Resolve the effective state at `now`.
 *
 * The stored `status` is what the billing system believes; this function is what
 * the product does. They differ on purpose: a period that ended yesterday while a
 * renewal is pending is still usable, for `GRACE_DAYS`.
 */
export function subscriptionState(
  subscription: SubscriptionLike | null,
  now: Date,
  graceDays: number = GRACE_DAYS,
): SubscriptionState {
  if (!subscription) {
    // No subscription row at all: treat as an unbilled trial that never expires, so
    // a self-serve signup is never locked out by a missing record.
    return {
      status: "trialing",
      phase: "trial",
      daysLeft: Number.POSITIVE_INFINITY,
      allowsNewBusiness: true,
      allowsReadAccess: true,
      notice: "none",
    };
  }

  const status = (["trialing", "active", "past_due", "cancelled"] as const).includes(
    subscription.status as SubscriptionStatus,
  )
    ? (subscription.status as SubscriptionStatus)
    : "past_due";

  const daysLeft = daysBetween(now, subscription.currentPeriodEnd);
  const graceEnd = new Date(subscription.currentPeriodEnd.getTime() + graceDays * DAY);

  if (status === "cancelled") {
    // Paid until currentPeriodEnd, then nothing new.
    const stillPaid = now < subscription.currentPeriodEnd;
    return {
      status,
      phase: stillPaid ? "paid" : "expired",
      daysLeft,
      allowsNewBusiness: stillPaid,
      allowsReadAccess: true,
      notice: stillPaid ? "none" : "expired",
    };
  }

  if (now < subscription.currentPeriodEnd) {
    return {
      status,
      phase: status === "trialing" ? "trial" : "paid",
      daysLeft,
      allowsNewBusiness: true,
      allowsReadAccess: true,
      notice: status === "trialing" && daysLeft <= 3 ? "trial_ending" : daysLeft <= 3 ? "payment_due" : "none",
    };
  }

  if (now < graceEnd) {
    return {
      status: "past_due",
      phase: "grace",
      daysLeft: daysBetween(now, graceEnd),
      allowsNewBusiness: true,
      allowsReadAccess: true,
      notice: "grace",
    };
  }

  return {
    status: "past_due",
    phase: "expired",
    daysLeft: daysBetween(now, graceEnd),
    allowsNewBusiness: false,
    allowsReadAccess: true,
    notice: "expired",
  };
}

/** The status a nightly job should store, without ever deleting anything. */
export function reconcileStatus(
  subscription: SubscriptionLike | null,
  now: Date,
  graceDays: number = GRACE_DAYS,
): SubscriptionStatus | null {
  if (!subscription) return null;
  const state = subscriptionState(subscription, now, graceDays);
  if (subscription.status === "cancelled") return "cancelled";
  if (state.phase === "grace" || state.phase === "expired") return "past_due";
  if (state.phase === "trial") return "trialing";
  return "active";
}

export type PlanLimits = { maxBranches: number; maxStaff: number };

export type LimitCheck = { ok: true } | { ok: false; code: "branch_limit" | "staff_limit"; limit: number };

/**
 * Plan limits are enforced on the way up and explained on the way down: a
 * downgrade never deletes a branch, it just refuses to add another one until the
 * business is back inside its limit.
 */
export function checkLimit(
  limits: PlanLimits | null,
  kind: "branch" | "staff",
  current: number,
): LimitCheck {
  if (!limits) return { ok: true };
  const limit = kind === "branch" ? limits.maxBranches : limits.maxStaff;
  if (current < limit) return { ok: true };
  return { ok: false, code: kind === "branch" ? "branch_limit" : "staff_limit", limit };
}

/** Price of one period, used for invoices and for the renewal reminder. */
export function periodAmount(plan: { priceMonthly: string | number; priceYearly: string | number }, interval: "monthly" | "yearly"): number {
  const raw = interval === "monthly" ? plan.priceMonthly : plan.priceYearly;
  return Math.round(Number(raw) * 100) / 100;
}

/** End of the period being paid for, extending an existing period when renewing. */
export function nextPeriodEnd(from: Date, interval: "monthly" | "yearly"): Date {
  const end = new Date(from.getTime());
  if (interval === "yearly") end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}
