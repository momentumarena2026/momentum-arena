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

test("the stuck case: typing what actually came in now saves", () => {
  // The whole report. The admin took ₹1,800 on a ₹2,000 booking, typed
  // 1800 over the cash figure, and Save stayed dead with nothing on
  // screen saying why.
  const got = at("1800");
  assert.equal(got.canSubmit, true, "a shortfall is a correction, not an error");
  assert.equal(got.outstanding, 200);
  assert.equal(got.reason, null);
  // And it says what saving will do, before it is done.
  assert.match(got.consequence!, /₹200 goes back to owed/);
});

test("the default reading of a shortfall never writes off a receivable", () => {
  // The conservative half of the design. Money not collected is money
  // still owed unless somebody says otherwise, because the opposite
  // default loses receivables silently and nobody finds out.
  const got = at("1800");
  assert.equal(got.discountN, 0, "nothing is absorbed by default");
  assert.equal(got.outstanding, 200);
});

test("the venue CAN absorb it, as a deliberate second choice", () => {
  // What the one-tap button fills in. The server slides
  // Booking.totalAmount and Payment.amount down by the discount delta,
  // which is exactly 'the venue let them off ₹200'.
  const got = at("1800", "0", "200");
  assert.equal(got.sum, 2000);
  assert.equal(got.outstanding, 0, "nothing left owed — it was given up, not collected");
  assert.equal(got.canSubmit, true);
  assert.match(got.consequence!, /drops to ₹1,800/);
});

test("an over-count is still refused — there is nowhere for it to go", () => {
  // Under-counting is a correction; over-counting is a typo. Saying
  // more came in than the booking is worth has no honest home.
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
  assert.equal(short.outstanding, 200, "against the venue's ₹800, not the ₹1,600 total");
  assert.equal(short.canSubmit, true);

  const over = evaluateSplit({ ...base, cashStr: "900", upiStr: "0", discountStr: "0" });
  assert.equal(over.canSubmit, false, "₹900 exceeds the venue's ₹800 share");
  assert.match(over.reason!, /₹800/, "measured against the venue portion, not the ₹1,600 total");
});

// ---------------------------------------------------------------------------
// What a correction does to the books.
// ---------------------------------------------------------------------------

import { planSplitCorrection } from "../lib/collection-split";

/**
 * The production booking this was reported from, exactly as stored:
 * ₹2,000, no advance, the whole lot recorded as cash at the venue.
 */
const live = {
  priorCash: 2000,
  priorUpi: 0,
  priorDiscount: 0,
  venueTotal: 2000,
  paymentAmount: 2000,
  bookingTotal: 2000,
  bookingDiscount: 0,
};

test("correcting ₹2,000 down to ₹1,800 reopens ₹200, and keeps the booking worth ₹2,000", () => {
  const plan = planSplitCorrection({
    ...live,
    cashAmount: 1800,
    upiAmount: 0,
    discountAmount: 0,
  });

  assert.equal(plan.newPaymentAmount, 1800, "only ₹1,800 ever arrived");
  assert.equal(plan.stillOwed, 200, "and ₹200 is owed again");
  assert.equal(plan.status, "PARTIAL", "so the amber collect block comes back");

  // The part that would be wrong if a shortfall were treated as a
  // discount: the customer still owes ₹200, so the booking is still
  // worth ₹2,000 and no discount was given.
  assert.equal(plan.newBookingTotal, 2000, "the booking is not cheaper — it is unpaid");
  assert.equal(plan.newBookingDiscount, 0);
  assert.equal(plan.newBookingOriginal, null, "no strike-through pill");
  assert.equal(plan.singleMethod, "CASH");
});

test("the same ₹200 given up as a discount lowers the booking instead", () => {
  const plan = planSplitCorrection({
    ...live,
    cashAmount: 1800,
    upiAmount: 0,
    discountAmount: 200,
  });

  assert.equal(plan.newPaymentAmount, 1800, "the same money arrived either way");
  assert.equal(plan.stillOwed, 0, "but nothing is owed — the venue gave it up");
  assert.equal(plan.status, "COMPLETED");
  assert.equal(plan.newBookingTotal, 1800, "the booking really is worth less");
  assert.equal(plan.newBookingDiscount, 200);
  assert.equal(plan.newBookingOriginal, 2000, "₹2,000 struck through to ₹1,800");
  assert.equal(plan.singleMethod, null, "a discount makes it no longer plain cash");
});

test("the two readings differ in the books, not in the till", () => {
  // The reason the default matters. Both record ₹1,800 collected; only
  // one of them keeps the ₹200 as money someone still has to pay.
  const owed = planSplitCorrection({ ...live, cashAmount: 1800, upiAmount: 0, discountAmount: 0 });
  const absorbed = planSplitCorrection({ ...live, cashAmount: 1800, upiAmount: 0, discountAmount: 200 });
  assert.equal(owed.newPaymentAmount, absorbed.newPaymentAmount);
  assert.notEqual(owed.newBookingTotal, absorbed.newBookingTotal);
  assert.equal(owed.stillOwed - absorbed.stillOwed, 200);
});

test("re-attributing without changing the amount moves no money", () => {
  // The original purpose of this form: the same ₹2,000, logged as UPI
  // rather than cash. Nothing about the totals should budge.
  const plan = planSplitCorrection({
    ...live,
    cashAmount: 0,
    upiAmount: 2000,
    discountAmount: 0,
  });
  assert.equal(plan.paymentAmountDelta, 0);
  assert.equal(plan.newPaymentAmount, 2000);
  assert.equal(plan.stillOwed, 0);
  assert.equal(plan.status, "COMPLETED");
  assert.equal(plan.newBookingTotal, 2000);
  assert.equal(plan.singleMethod, "UPI_QR");
});

test("withdrawing a discount that was never given raises the booking back", () => {
  // The reverse correction, and the reason originalAmount is
  // re-derived rather than preserved: dropping the discount to zero
  // must clear the strike-through pill, not strand a stale one.
  const plan = planSplitCorrection({
    priorCash: 1800,
    priorUpi: 0,
    priorDiscount: 200,
    cashAmount: 2000,
    upiAmount: 0,
    discountAmount: 0,
    venueTotal: 2000,
    paymentAmount: 1800,
    bookingTotal: 1800,
    bookingDiscount: 200,
  });
  assert.equal(plan.newPaymentAmount, 2000);
  assert.equal(plan.newBookingTotal, 2000);
  assert.equal(plan.newBookingDiscount, 0);
  assert.equal(plan.newBookingOriginal, null, "the pill is cleared, not stranded");
  assert.equal(plan.stillOwed, 0);
});

test("a part-advance booking: the advance is never re-attributed", () => {
  // ₹1,600 booking, ₹800 advance already taken. This form governs the
  // ₹800 the venue collected, and a shortfall must reopen against that
  // ₹800 — never against the ₹1,600, which would invent a debt the
  // customer already settled.
  const plan = planSplitCorrection({
    priorCash: 300,
    priorUpi: 500,
    priorDiscount: 0,
    cashAmount: 600,
    upiAmount: 0,
    discountAmount: 0,
    venueTotal: 800,
    paymentAmount: 1600, // ₹800 advance + ₹800 collected
    bookingTotal: 1600,
    bookingDiscount: 0,
  });
  assert.equal(plan.stillOwed, 200, "against the venue's ₹800");
  assert.equal(plan.newPaymentAmount, 1400, "₹800 advance + ₹600 collected");
  assert.equal(plan.newBookingTotal, 1600, "the advance is untouched");
});
