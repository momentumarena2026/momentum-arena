/**
 * December Night Slam 2026 — the offer, in one place.
 *
 * Cricket and football full turf at ₹1800/hour on NIGHT slots, when
 * the customer books at least two hours back-to-back. Whole of
 * December, every day.
 *
 * Three things key off these constants and must not drift: the coupon
 * seed, the push campaign, and the artwork's copy. The push quotes a
 * rupee figure out loud, which is only true while the coupon says it
 * is — the same discipline `lib/navratri-2026.ts` installed and
 * `lib/diwali-2026.ts` carried.
 *
 * ── HOW "NIGHT ONLY" IS ENFORCED, WHICH IS NOT HOW YOU'D GUESS ───────
 * There is no hour condition on the coupon, deliberately. TARGET_PRICE
 * floors its saving at zero PER SLOT, and the price table does the
 * rest:
 *
 *     05:00–17:00   ₹1600   already below ₹1800 → untouched
 *     17:00–02:00   ₹2000   → ₹1800, a ₹200/hour saving
 *
 * So the offer lands exactly on the floodlit band and cannot touch a
 * daytime slot, without a rule that could fall out of step with the
 * price table. If the off-peak rate is ever raised above ₹1800, that
 * stops being true and this module needs an explicit hour condition —
 * `tests/december-2026.test.ts` asserts the relationship so the change
 * cannot pass unnoticed.
 *
 * The existing TIME_WINDOW condition would NOT have worked: it checks
 * the hour the customer is REDEEMING at, not the hours being booked,
 * so a 2pm purchase of an 8pm slot would fail it and a 10pm purchase
 * of a 7am slot would pass. Same class of mistake as gotcha 20.
 *
 * ── WHY A MINIMUM, AND WHY IT IS "CONSECUTIVE" ───────────────────────
 * The offer exists to sell BLOCKS of night time, not single hours.
 * Two hours with a gap between them leaves the pitch empty in the
 * middle and is worth less than one continuous two-hour booking, so
 * the condition asks for a run rather than a count — see
 * `lib/consecutive-slots.ts`. A three-hour block gets ₹1800 on all
 * three: "minimum" means minimum.
 */

/** First PLAY date the night rate applies to, IST calendar date. */
export const DECEMBER_FROM = "2026-12-01";

/** Last PLAY date, IST calendar date, inclusive. */
export const DECEMBER_TO = "2026-12-31";

/**
 * The night rate, WHOLE RUPEES per hour.
 *
 * Quoted in the push copy, the banners and the Instagram post, and
 * used by the coupon seed, so the number lives here once.
 */
export const DECEMBER_NIGHT_RATE = 1800;

/** What a night hour costs without the offer. Used to state the saving. */
export const DECEMBER_PEAK_RATE = 2000;

/** What a daytime hour costs. Below the target, which is what keeps
 *  the offer off daytime slots — see the header. */
export const DECEMBER_OFF_PEAK_RATE = 1600;

/** Hours in a row the customer must book to earn the rate. */
export const DECEMBER_MIN_CONSECUTIVE = 2;

/** The coupon code. Auto-applied, so customers never have to type it —
 *  it exists for the audit trail and for anyone who saw it advertised. */
export const DECEMBER_CODE = "NIGHT1800";

/** Saving per hour, derived rather than restated. */
export const DECEMBER_SAVING_PER_HOUR =
  DECEMBER_PEAK_RATE - DECEMBER_NIGHT_RATE;

/** Saving on the smallest qualifying booking — the figure the artwork
 *  leads with, because "₹200/hour off" understates a block. */
export const DECEMBER_MIN_SAVING =
  DECEMBER_SAVING_PER_HOUR * DECEMBER_MIN_CONSECUTIVE;

/** The floodlit band, for copy only. The coupon does not read these —
 *  the per-slot floor does the work. */
export const DECEMBER_NIGHT_FROM_HOUR = 17;
export const DECEMBER_NIGHT_TO_HOUR = 26; // 02:00, arena numbering

/** "5 PM" / "2 AM" for the artwork, from the same numbers. */
export function hourLabel(hour: number): string {
  const h = hour % 24;
  const suffix = h < 12 ? "AM" : "PM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${suffix}`;
}

// ── The push campaign ────────────────────────────────────────────
//
// SIX sends across the month, not thirty-one. A dated occasion sets
// the everyday pool aside for its duration (see `pickLine` in
// lib/daily-push-lines.ts), so one window spanning all of December
// would mean a month in which the ONLY thing anybody hears from us is
// this offer. Six single-day windows keep the campaign loud on the
// days that matter and leave the rest of the month to the ordinary
// rotation.
//
// Friday-weighted on purpose: the booking that fills a Saturday night
// is made on Friday evening. The exceptions are the launch (1 Dec,
// a Tuesday — the offer starts when it starts) and the last call.
//
// One tag per DAY rather than one shared `night-slam` tag, for the
// reason the Diwali run learned the hard way: inside a topical pool
// it is least-recently-used and LRU breaks ties on a cuid, so a
// shared tag leaves the ORDER to chance and can open the campaign
// with "last chance". One tag per day makes the pool a single line.
export const DECEMBER_PUSH_DATES = [
  "2026-12-01", // Tuesday — launch
  "2026-12-04", // Friday — first weekend
  "2026-12-11", // Friday
  "2026-12-18", // Friday
  "2026-12-25", // Friday — Christmas night
  "2026-12-30", // Wednesday — last call, two nights left
] as const;

/** `night-slam-d1` … `night-slam-d6`, one per send. */
export function decemberPushTag(index: number): string {
  return `night-slam-d${index + 1}`;
}

export const DECEMBER_PUSH_TAGS = DECEMBER_PUSH_DATES.map((_, i) =>
  decemberPushTag(i),
);

/** Every push date falls inside the offer, which is what lets the copy
 *  quote the rate in the present tense. Asserted by the tests. */
export const DECEMBER_PUSH_DAYS = DECEMBER_PUSH_DATES.length;
