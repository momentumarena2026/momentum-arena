/**
 * "At least N hours in a row."
 *
 * Pins the distinction the December offer turns on: two hours is not
 * two CONSECUTIVE hours, and the arena's past-midnight numbering
 * (24 = midnight, 25 = 1am) has to count as consecutive or the offer
 * silently refuses exactly the late block it exists to sell.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  hasConsecutiveRun,
  longestConsecutiveRun,
} from "../lib/consecutive-slots";

test("an unbroken block measures its own length", () => {
  assert.equal(longestConsecutiveRun([19, 20]), 2);
  assert.equal(longestConsecutiveRun([19, 20, 21]), 3);
  assert.equal(longestConsecutiveRun([17]), 1);
});

test("a gap breaks the run", () => {
  // The case the rule exists for: two hours, no block, pitch empty
  // in between.
  assert.equal(longestConsecutiveRun([18, 22]), 1);
  assert.equal(hasConsecutiveRun([18, 22], 2), false);
});

test("the longest run wins when there are several", () => {
  assert.equal(longestConsecutiveRun([9, 10, 14, 18, 19, 20]), 3);
  assert.equal(hasConsecutiveRun([9, 10, 14, 18, 19, 20], 3), true);
  assert.equal(hasConsecutiveRun([9, 10, 14, 18, 19, 20], 4), false);
});

test("past-midnight hours are consecutive by arithmetic", () => {
  // 23:00 → 02:00 is stored as 23,24,25 — NOT 23,0,1. Normalising
  // into 0–23 anywhere on this path would read as three separate
  // hours and refuse the late block the offer is aimed at.
  assert.equal(longestConsecutiveRun([23, 24, 25]), 3);
  assert.equal(hasConsecutiveRun([24, 25], 2), true);
});

test("order does not matter", () => {
  assert.equal(longestConsecutiveRun([21, 19, 20]), 3);
});

test("a repeated hour is one hour, not a block", () => {
  // A malformed hold must not be able to buy the rate by repeating
  // itself.
  assert.equal(longestConsecutiveRun([18, 18]), 1);
  assert.equal(hasConsecutiveRun([18, 18], 2), false);
});

test("nothing selected is never a block", () => {
  assert.equal(longestConsecutiveRun([]), 0);
  assert.equal(hasConsecutiveRun([], 2), false);
  assert.equal(hasConsecutiveRun([], 1), false);
});

test("a minimum of one asks only that something was selected", () => {
  assert.equal(hasConsecutiveRun([18], 1), true);
  assert.equal(hasConsecutiveRun([18, 22], 1), true);
});

test("non-integer hours are ignored rather than trusted", () => {
  assert.equal(longestConsecutiveRun([18, NaN, 19]), 2);
});
