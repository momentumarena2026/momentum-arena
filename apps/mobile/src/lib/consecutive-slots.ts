/**
 * MIRROR of web's `lib/consecutive-slots.ts` — keep the two IN SYNC.
 * `tests/consecutive-slots.parity.test.ts` runs both copies over the
 * same inputs and fails the build if they disagree.
 *
 * A copy rather than an import because apps/mobile is its own package.
 * Both the web create-booking form and the app's one preview the same
 * coupon, and a preview that disagrees with the server is a figure the
 * counter reads out loud and then cannot honour.
 *
 * "At least N hours in a row" — the rule behind offers that are sold
 * as a block rather than by the hour.
 *
 * Pure and dependency-free so the coupon validator, the tests and any
 * future display can share one answer.
 *
 * ── WHY RUN LENGTH AND NOT A COUNT ───────────────────────────────────
 * "Minimum 2 consecutive hours" is not "minimum 2 hours". A customer
 * who books 18:00 and 22:00 has two hours and no block — the pitch
 * still sits empty between them, which is the thing the offer exists
 * to avoid. Counting slots would hand them the rate anyway.
 *
 * Arena hours legitimately run past midnight: the late slots are
 * stored as 24, 25 and 26 rather than 0, 1 and 2, so a 23:00 → 01:00
 * booking is [23, 24, 25] and is consecutive by plain arithmetic. That
 * is the whole reason the schema numbers them that way, and it is why
 * this function must never normalise an hour into 0–23.
 */

/**
 * The longest unbroken run of hours in the list.
 *
 * Unsorted input is fine, and duplicates are ignored rather than
 * counted twice — a malformed hold claiming [18, 18] has one hour, not
 * a two-hour block.
 */
export function longestConsecutiveRun(hours: number[]): number {
  const unique = [...new Set(hours.filter((h) => Number.isInteger(h)))].sort(
    (a, b) => a - b,
  );
  if (unique.length === 0) return 0;

  let best = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i++) {
    run = unique[i] === unique[i - 1] + 1 ? run + 1 : 1;
    if (run > best) best = run;
  }
  return best;
}

/** Does this set of hours contain a block of at least `minimum`? */
export function hasConsecutiveRun(hours: number[], minimum: number): boolean {
  if (minimum <= 1) return hours.length > 0;
  return longestConsecutiveRun(hours) >= minimum;
}
