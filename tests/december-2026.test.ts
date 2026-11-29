/**
 * December Night Slam — the arithmetic the artwork and the push copy
 * quote out loud.
 *
 * The load-bearing assertion is the last one. "Night only" is not a
 * rule on the coupon; it is a consequence of the target price sitting
 * between the two bands in the price table. If anybody raises the
 * off-peak rate above ₹1800, the offer silently starts discounting
 * daytime slots and no other test in this repo would notice.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  DECEMBER_CODE,
  DECEMBER_FROM,
  DECEMBER_MIN_CONSECUTIVE,
  DECEMBER_MIN_SAVING,
  DECEMBER_NIGHT_RATE,
  DECEMBER_OFF_PEAK_RATE,
  DECEMBER_PEAK_RATE,
  DECEMBER_SAVING_PER_HOUR,
  DECEMBER_PUSH_DATES,
  DECEMBER_PUSH_DAYS,
  DECEMBER_PUSH_TAGS,
  DECEMBER_TO,
  hourLabel,
} from "../lib/december-2026";
import { DEFAULT_DAILY_PUSH_LINES } from "../lib/daily-push-library";

test("the window is the whole of December 2026", () => {
  assert.equal(DECEMBER_FROM, "2026-12-01");
  assert.equal(DECEMBER_TO, "2026-12-31");
  // Both are real dates that round-trip — "2026-12-32" would sail
  // through a string comparison and quietly never match a play date.
  for (const key of [DECEMBER_FROM, DECEMBER_TO]) {
    assert.equal(new Date(`${key}T00:00:00.000Z`).toISOString().slice(0, 10), key);
  }
  assert.ok(DECEMBER_FROM < DECEMBER_TO);
});

test("the saving the artwork quotes is the saving the coupon gives", () => {
  assert.equal(DECEMBER_SAVING_PER_HOUR, 200);
  assert.equal(DECEMBER_MIN_SAVING, 400);
  assert.equal(
    DECEMBER_MIN_SAVING,
    (DECEMBER_PEAK_RATE - DECEMBER_NIGHT_RATE) * DECEMBER_MIN_CONSECUTIVE,
  );
});

test("the rate is a discount on night slots", () => {
  assert.ok(
    DECEMBER_NIGHT_RATE < DECEMBER_PEAK_RATE,
    "a target at or above the peak rate would discount nothing",
  );
});

test("NIGHT ONLY: the target sits above the daytime rate", () => {
  // This is what keeps the offer off daytime slots without an hour
  // condition — TARGET_PRICE floors per slot, so a ₹1600 hour is
  // already below the ₹1800 target and is left alone.
  assert.ok(
    DECEMBER_OFF_PEAK_RATE < DECEMBER_NIGHT_RATE,
    "a daytime rate at or above the target would start getting discounted, " +
      "and the offer is advertised as night-only — add an explicit hour " +
      "condition before changing this",
  );
});

test("the minimum is a real block, not a single hour", () => {
  assert.ok(DECEMBER_MIN_CONSECUTIVE >= 2);
});

test("the code is quotable", () => {
  assert.match(DECEMBER_CODE, /^[A-Z0-9]{4,12}$/);
});

test("hour labels read the way a poster needs them", () => {
  assert.equal(hourLabel(17), "5 PM");
  assert.equal(hourLabel(21), "9 PM");
  // Arena hours run past midnight: 24 is midnight, 26 is 2 AM.
  assert.equal(hourLabel(24), "12 AM");
  assert.equal(hourLabel(26), "2 AM");
});

// ── the push campaign ────────────────────────────────────────────

test("every push day falls inside the offer window", () => {
  // The copy quotes the rate in the present tense ("raat ke slots
  // ₹1800 per hour"). A send outside the window would be a promise
  // the counter has to honour on a day the coupon refuses — the
  // mistake the Diwali teaser had to be written around.
  for (const day of DECEMBER_PUSH_DATES) {
    assert.ok(
      day >= DECEMBER_FROM && day <= DECEMBER_TO,
      `${day} is outside ${DECEMBER_FROM}–${DECEMBER_TO}`,
    );
  }
});

test("push days are distinct, in order, and few", () => {
  const days = [...DECEMBER_PUSH_DATES];
  assert.equal(new Set(days).size, days.length, "a repeated day");
  assert.deepEqual(days, [...days].sort(), "out of order");
  // A dated occasion sets the everyday pool aside, so a send on every
  // day of December would be a month of nothing but this offer.
  assert.ok(days.length <= 8, "too many dated windows for one month");
});

test("one tag per day, and every tag has exactly one line", () => {
  assert.equal(DECEMBER_PUSH_TAGS.length, DECEMBER_PUSH_DAYS);
  assert.equal(new Set(DECEMBER_PUSH_TAGS).size, DECEMBER_PUSH_DAYS);

  for (const tag of DECEMBER_PUSH_TAGS) {
    const matches = DEFAULT_DAILY_PUSH_LINES.filter((l) =>
      (l.tags ?? []).includes(tag),
    );
    // Exactly one: inside a topical pool the winner is least-recently-
    // used and LRU breaks ties on a cuid, so two lines on one tag
    // leaves which-one-sends to chance.
    assert.equal(matches.length, 1, `${tag} has ${matches.length} lines`);
  }
});

test("the campaign copy quotes the real rate and the real rule", () => {
  for (const tag of DECEMBER_PUSH_TAGS) {
    const line = DEFAULT_DAILY_PUSH_LINES.find((l) =>
      (l.tags ?? []).includes(tag),
    )!;
    const text = `${line.title} ${line.body}`;
    assert.match(
      text,
      new RegExp(`₹${DECEMBER_NIGHT_RATE}`),
      `${tag} does not quote ₹${DECEMBER_NIGHT_RATE}`,
    );
    // "do ghante" alone reads as two hours anywhere in the evening.
    // The offer needs them back-to-back, so the copy says "saath".
    assert.match(
      text,
      /do ghante/,
      `${tag} does not state the two-hour minimum`,
    );
  }
});

test("no campaign line promises a sport the offer excludes", () => {
  for (const tag of DECEMBER_PUSH_TAGS) {
    const line = DEFAULT_DAILY_PUSH_LINES.find((l) =>
      (l.tags ?? []).includes(tag),
    )!;
    const text = `${line.title} ${line.body}`.toLowerCase();
    for (const excluded of ["pickleball", "table tennis", "bowling"]) {
      assert.ok(
        !text.includes(excluded),
        `${tag} mentions ${excluded}, which this offer does not cover`,
      );
    }
  }
});
