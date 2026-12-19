/**
 * The collection-split Save gate.
 *
 * Written from a real correction that got stuck: a ₹2,000 booking where
 * only ₹1,800 was taken at the venue. The admin typed 1800 over the
 * cash figure and Save stayed dead, with nothing on screen saying why.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { evaluateSplit } from "../lib/collection-split";

/** The reported booking: ₹2,000, no advance, all of it recorded as cash. */
const reported = {
  venueTotal: 2000,
  initialCash: 2000,
  initialUpi: 0,
  initialDiscount: 0,
};
const at = (cashStr: string, upiStr = "0", discountStr = "0") =>
  evaluateSplit({ ...reported, cashStr, upiStr, discountStr });

test("the stuck case: Save is off, and now says why", () => {
  const got = at("1800");
  assert.equal(got.canSubmit, false, "still refused — the three columns must add up");
  assert.equal(got.shortfall, 200);
  // The actual defect. The rule was right; its silence was not.
  assert.ok(got.reason, "a disabled Save must say what it wants");
  assert.match(got.reason!, /₹200 short/);
  assert.match(got.reason!, /₹2,000/, "and name the figure it is measuring against");
});

test("the way out: recording the gap as a discount enables Save", () => {
  // What the amber one-tap button fills in. This is not a workaround —
  // the server slides Booking.totalAmount and Payment.amount down by
  // the discount delta, which is exactly 'the venue absorbed ₹200'.
  const got = at("1800", "0", "200");
  assert.equal(got.sum, 2000);
  assert.equal(got.canSubmit, true);
  assert.equal(got.reason, null);
});

test("an over-count is refused, and says so in the other direction", () => {
  const got = at("2500");
  assert.equal(got.canSubmit, false);
  assert.match(got.reason!, /₹500 more than/);
});

test("clearing a box to retype it no longer kills Save", () => {
  // The regression that made every edit feel broken on the way in: an
  // empty cash or UPI box counted as INVALID rather than as zero, so
  // Save died mid-keystroke with no explanation.
  const mid = evaluateSplit({ ...reported, cashStr: "", upiStr: "2000", discountStr: "" });
  assert.equal(mid.canSubmit, true, "cash emptied, the whole sum moved to UPI");
  assert.equal(mid.cashN, 0);
  assert.equal(mid.discountN, 0);
});

test("an empty form is still refused", () => {
  const got = evaluateSplit({ ...reported, cashStr: "", upiStr: "", discountStr: "" });
  assert.equal(got.canSubmit, false);
  assert.match(got.reason!, /at least one collected amount/);
});

test("a discount cannot swallow the entire collection", () => {
  // Sums to the venue total, but records that nothing was taken. That
  // is a write-off, not a collection split, and it is not this form's
  // job — the server refuses it too.
  const got = at("0", "0", "2000");
  assert.equal(got.canSubmit, false);
  assert.match(got.reason!, /at least one collected amount/);
});

test("re-saving an untouched split is refused", () => {
  const got = at("2000");
  assert.equal(got.canSubmit, false);
  assert.match(got.reason!, /Nothing has changed/);
});

test("a negative figure is rejected, not silently read as zero", () => {
  const got = at("-500", "2500");
  assert.equal(got.canSubmit, false);
  assert.match(got.reason!, /whole rupee amounts/);
});

test("a part-advance booking measures against the venue portion only", () => {
  // ₹1,600 booking, ₹800 advance: this form governs the ₹800 taken at
  // the venue, and must never offer to re-attribute the advance.
  const base = { venueTotal: 800, initialCash: 300, initialUpi: 500, initialDiscount: 0 };
  const short = evaluateSplit({ ...base, cashStr: "600", upiStr: "0", discountStr: "0" });
  assert.equal(short.shortfall, 200);
  assert.match(short.reason!, /₹800/, "measured against the venue portion, not the ₹1,600 total");

  const ok = evaluateSplit({ ...base, cashStr: "600", upiStr: "0", discountStr: "200" });
  assert.equal(ok.canSubmit, true);
});
