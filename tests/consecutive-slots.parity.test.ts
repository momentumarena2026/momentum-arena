/**
 * Parity for the consecutive-hours rule.
 *
 * `lib/consecutive-slots.ts` and `apps/mobile/src/lib/consecutive-slots.ts`
 * are a mirrored pair: the web create-booking form and the app's one
 * both decide whether to PREVIEW a block-rate discount, and the server
 * decides whether to GIVE it. All three must agree, or the counter
 * quotes a figure on one device that the booking refuses.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  hasConsecutiveRun as webHas,
  longestConsecutiveRun as webRun,
} from "../lib/consecutive-slots";
import {
  hasConsecutiveRun as mobHas,
  longestConsecutiveRun as mobRun,
} from "../apps/mobile/src/lib/consecutive-slots";

/** Every selection shape a slot picker can produce, plus the
 *  past-midnight hours the arena actually uses. */
function* selections(): Generator<number[]> {
  yield [];
  for (const h of [5, 17, 23, 24, 25, 26]) yield [h];
  yield [19, 20];
  yield [19, 21];
  yield [18, 22];
  yield [19, 20, 21];
  yield [9, 10, 14, 18, 19, 20];
  yield [23, 24, 25];
  yield [24, 25, 26];
  yield [21, 19, 20];
  yield [18, 18];
  yield [17, 18, 19, 20, 21, 22, 23, 24, 25, 26];
  yield [5, 7, 9, 11];
}

test("both copies answer identically for every selection", () => {
  let checked = 0;
  for (const hours of selections()) {
    assert.equal(
      mobRun([...hours]),
      webRun([...hours]),
      `run length diverged for ${JSON.stringify(hours)}`,
    );
    for (const need of [1, 2, 3, 4, 10]) {
      assert.equal(
        mobHas([...hours], need),
        webHas([...hours], need),
        `hasConsecutiveRun(${JSON.stringify(hours)}, ${need}) diverged`,
      );
      checked++;
    }
  }
  assert.ok(checked > 50, `expected a real sweep, ran ${checked}`);
});
