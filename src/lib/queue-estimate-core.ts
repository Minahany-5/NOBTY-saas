/**
 * Pure queue-wait maths — no database access, so `npm run test:queue` can run it
 * directly. The database glue lives in `queue-estimate.ts`.
 */
/**
 * How long a walk-in should expect to wait, taking booked customers into account.
 *
 * The queue used to assume a flat 12 minutes per person ahead of you, which is
 * wrong as soon as the calendar has confirmed bookings: those customers hold
 * the chair at a fixed time, so a walk-in whose turn lands inside a booking is
 * necessarily served after it. Booked customers get priority — the ticket is
 * pushed back instead of colliding with the appointment (appointments are
 * protected against overlapping each other by the `appointments_no_staff_overlap`
 * exclusion constraint; queue tickets are not, so the order has to be modelled).
 */

export const DEFAULT_SERVICE_MINUTES = 12;
/** Never promise a walk-in "your turn now" while the chair is still occupied. */
const MIN_LOOKAHEAD_MINUTES = 5;

export type QueueBooking = {
  staffId: string | null;
  startsAt: Date;
  endsAt: Date;
};

export type QueueTicketAhead = {
  staffId: string | null;
  durationMinutes: number;
};

export type QueueEstimate = {
  /** When the walk-in can realistically expect to be seen. */
  startAt: Date;
  waitMinutes: number;
  /** A confirmed booking occupies the chair inside the walk-in's window. */
  delayedByBooking: boolean;
  /** The earliest booking that pushed the estimate back. */
  blockingBookingAt: Date | null;
};

const minutesOf = (ticket: QueueTicketAhead) =>
  Math.max(1, Number.isFinite(ticket.durationMinutes) ? ticket.durationMinutes : DEFAULT_SERVICE_MINUTES);

/**
 * Pure timeline simulation — no database access, so it is unit tested directly
 * (`npm run test:queue`).
 *
 * @param input.waitingAhead tickets already waiting, in arrival order
 * @param input.bookings     pending/confirmed appointments from `now` onwards
 * @param input.activeStaff  number of chairs; only used when no staff is chosen
 */
export function estimateQueueStart(input: {
  now: Date;
  serviceMinutes?: number;
  staffId?: string | null;
  waitingAhead: QueueTicketAhead[];
  bookings: QueueBooking[];
  activeStaff?: number;
}): QueueEstimate {
  const now = input.now;
  const serviceMinutes = Math.max(1, input.serviceMinutes ?? DEFAULT_SERVICE_MINUTES);
  const chosenStaff = input.staffId ?? null;
  const lanes = chosenStaff ? 1 : Math.max(1, input.activeStaff ?? 1);

  const relevantTickets = chosenStaff
    ? input.waitingAhead.filter((ticket) => !ticket.staffId || ticket.staffId === chosenStaff)
    : input.waitingAhead;
  const aheadMinutes = relevantTickets.reduce((sum, ticket) => sum + minutesOf(ticket), 0);
  const queueMinutes = Math.ceil(aheadMinutes / lanes);

  let cursor = new Date(now.getTime() + queueMinutes * 60_000);

  const relevantBookings = input.bookings
    .filter((booking) => (chosenStaff ? !booking.staffId || booking.staffId === chosenStaff : true))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  let blocking: Date | null = null;
  // Each pass can only be blocked by a booking that starts before the end of the
  // window, so ten passes is far more than a day of bookings can chain.
  for (let pass = 0; pass < 10; pass += 1) {
    const windowEnd = new Date(cursor.getTime() + serviceMinutes * 60_000);
    const overlap = relevantBookings.find(
      (booking) => booking.endsAt.getTime() > cursor.getTime() && booking.startsAt.getTime() < windowEnd.getTime(),
    );
    if (!overlap) break;
    cursor = new Date(Math.max(cursor.getTime(), overlap.endsAt.getTime()));
    if (!blocking) blocking = overlap.startsAt;
  }

  const waitMinutes = Math.max(0, Math.ceil((cursor.getTime() - now.getTime()) / 60_000));
  return {
    startAt: cursor,
    waitMinutes: Math.max(MIN_LOOKAHEAD_MINUTES, waitMinutes),
    delayedByBooking: blocking !== null,
    blockingBookingAt: blocking,
  };
}

