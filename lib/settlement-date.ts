/**
 * Reading a hand-entered "this money arrived on" date for the two
 * venue-side ledgers — `BookingSettlement` and `CafeOrderSettlement`.
 *
 * Both ledgers exist so the collections report can say WHEN cash moved,
 * and both are written by someone at a counter who may be recording
 * yesterday's takings. So the date is an input, not a timestamp, and it
 * decides which IST day's column the money lands in. That makes a bad
 * date silently wrong rather than loudly broken, which is why the
 * parsing lives here once instead of twice:
 *
 *  - A FUTURE date is rejected. Money cannot already have arrived, and
 *    a stray "2027" typed into a date field would park the amount in a
 *    column nobody looks at for a year.
 *  - TODAY is stored as the real current timestamp, not as midnight, so
 *    two instalments taken an hour apart stay in the order they
 *    happened. Only a back-date is stored as a bare day.
 *  - A back-date is stored as 00:00 UTC of that day, which is 05:30 IST
 *    the SAME morning. Every report buckets by `receivedAt + 330
 *    minutes`, so that lands on the intended IST day with the most room
 *    on either side — the one thing not to "fix" by storing IST
 *    midnight, which is 18:30 UTC the day BEFORE and reads as the wrong
 *    day to anything that forgets the shift.
 *
 * `notBefore` lets a caller refuse a date earlier than the thing being
 * paid for: a booking's balance cannot have been handed over before the
 * booking was made. It is compared by IST DAY, not by instant, because
 * 05:30 IST on the day a booking was created at 20:00 is a legitimate
 * "that day" answer.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The IST calendar day an instant falls in, as `YYYY-MM-DD`. */
export function istDayString(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export type ReceivedAt =
  | { ok: true; date: Date; backdated: boolean }
  | { ok: false; error: string };

/**
 * Turn an optional `YYYY-MM-DD` from a form into the instant to store.
 * Omitted or blank means "now", which is what every caller did before
 * the date field existed.
 */
export function parseReceivedAt(
  input: string | null | undefined,
  opts: {
    /** Injectable for tests; defaults to the real clock. */
    now?: Date;
    /** Earliest acceptable IST day, as an instant. */
    notBefore?: Date;
    /** Message for a date earlier than `notBefore`. */
    notBeforeError?: string;
  } = {},
): ReceivedAt {
  const now = opts.now ?? new Date();
  const day = (input ?? "").trim();
  if (day === "") return { ok: true, date: now, backdated: false };

  if (!DATE_ONLY.test(day)) {
    return { ok: false, error: "Enter the date as YYYY-MM-DD" };
  }
  const date = new Date(`${day}T00:00:00Z`);
  // Catches 2026-02-30 and friends: a real day round-trips to itself,
  // an overflowed one either fails to parse or comes back as a
  // different day.
  if (Number.isNaN(date.getTime()) || istDayString(date) !== day) {
    return { ok: false, error: `${day} is not a real date` };
  }

  const today = istDayString(now);
  if (day > today) {
    return { ok: false, error: "Money can't be received on a future date" };
  }
  if (opts.notBefore && day < istDayString(opts.notBefore)) {
    return {
      ok: false,
      error: opts.notBeforeError ?? "That date is too early",
    };
  }
  // Today keeps the clock time, so same-day instalments stay ordered.
  if (day === today) return { ok: true, date: now, backdated: false };
  return { ok: true, date, backdated: true };
}
