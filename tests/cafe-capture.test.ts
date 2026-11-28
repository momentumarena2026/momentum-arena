/**
 * Correcting what a cafe order's counter payment captured.
 *
 * The case these rules exist for: an order rung up at ₹1,073 was
 * recorded as ₹993 collected, so the floor sees ₹80 pending when ₹160
 * is actually owed. Fixing that means moving the captured figure AND
 * restating how it was tendered, together — because
 * `actions/admin-collections.ts` reads splitCashAmount /
 * splitUpiAmount straight out as the day's cash and online takings. A
 * split left pointing at the old amount does not look broken on the
 * order page; it quietly misreports the till.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  pendingAfterCapture,
  resolveCaptureEdit,
  resolveSettlementEdit,
  statusForCapture,
  type PrevCapture,
} from "../lib/cafe-capture";

/** The order from the screenshot: ₹1,073 bill, ₹993 taken as a split. */
const SPLIT_PREV: PrevCapture = {
  amount: 993,
  splitCashAmount: 285,
  splitUpiAmount: 708,
  splitDiscountAmount: null,
};

const SINGLE_PREV: PrevCapture = {
  amount: 500,
  splitCashAmount: null,
  splitUpiAmount: null,
  splitDiscountAmount: null,
};

function ok(r: ReturnType<typeof resolveCaptureEdit>) {
  assert.equal(r.ok, true, r.ok ? "" : `unexpected refusal: ${r.error}`);
  if (!r.ok) throw new Error("unreachable");
  return r.value;
}

function err(r: ReturnType<typeof resolveCaptureEdit>) {
  assert.equal(r.ok, false, "expected a refusal");
  if (r.ok) throw new Error("unreachable");
  return r.error;
}

// ── the reported case ────────────────────────────────────────────

test("correcting 993 to 913 leaves 160 pending, not 80", () => {
  const before = pendingAfterCapture(1073, 993, 0);
  assert.equal(before, 80);

  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 913,
      split: { cashAmount: 285, upiAmount: 628 },
    }),
  );
  assert.equal(v.amount, 913);
  assert.equal(v.pendingAfter, 160);
  assert.equal(v.status, "PARTIAL");
  assert.equal(v.amountChanged, true);
  assert.equal(v.splitChanged, true);
  assert.deepEqual(v.split, {
    splitCashAmount: 285,
    splitUpiAmount: 628,
    splitDiscountAmount: null,
  });
});

// ── the invariant the till reports depend on ─────────────────────

test("a split must add up to the captured amount, not the bill", () => {
  const e = err(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 913,
      // The old slices — they still sum to 993.
      split: { cashAmount: 285, upiAmount: 708 },
    }),
  );
  assert.match(e, /add up to the captured ₹913/);
});

test("moving the amount on a split payment without restating it is refused", () => {
  // The dangerous case: allowed through, the order page would show
  // ₹913 captured while the collections report still counted ₹993 of
  // cash+UPI for that day.
  const e = err(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 913,
    }),
  );
  assert.match(e, /re-enter the cash \/ UPI \/ discount breakdown/);
});

test("a single-method payment's amount moves on its own", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 800,
      settledLater: 0,
      prev: SINGLE_PREV,
      amount: 600,
    }),
  );
  assert.equal(v.amount, 600);
  assert.equal(v.split, null, "no split columns to write");
  assert.equal(v.pendingAfter, 200);
});

// ── the ceiling ──────────────────────────────────────────────────

test("captured cannot exceed the bill", () => {
  const e = err(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SINGLE_PREV,
      amount: 1200,
    }),
  );
  assert.match(e, /cannot exceed the order total ₹1073/);
});

test("money already settled later lowers the ceiling", () => {
  // ₹1,073 bill, ₹80 arrived later. The counter row can only ever
  // account for the other ₹993 — more would book money twice.
  const e = err(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 80,
      prev: SPLIT_PREV,
      amount: 1073,
      split: { cashAmount: 365, upiAmount: 708 },
    }),
  );
  assert.match(e, /cannot exceed ₹993/);

  // Exactly at the ceiling is fine.
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 80,
      prev: SPLIT_PREV,
      amount: 993,
      split: { cashAmount: 285, upiAmount: 708 },
    }),
  );
  assert.equal(v.pendingAfter, 0);
  assert.equal(v.status, "COMPLETED", "counter + later covers the bill");
});

test("a negative captured amount is refused", () => {
  assert.match(
    err(
      resolveCaptureEdit({
        totalAmount: 500,
        settledLater: 0,
        prev: SINGLE_PREV,
        amount: -1,
      }),
    ),
    /cannot be negative/,
  );
});

// ── shape of what gets written ───────────────────────────────────

test("an all-discount collection is refused as refund-shaped", () => {
  assert.match(
    err(
      resolveCaptureEdit({
        totalAmount: 300,
        settledLater: 0,
        prev: SPLIT_PREV,
        amount: 300,
        split: { discountAmount: 300 },
      }),
    ),
    /cash or UPI must be positive/,
  );
});

test("a discount slice counts towards the captured amount", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1000,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 1000,
      split: { cashAmount: 400, upiAmount: 500, discountAmount: 100 },
    }),
  );
  assert.deepEqual(v.split, {
    splitCashAmount: 400,
    splitUpiAmount: 500,
    splitDiscountAmount: 100,
  });
  assert.equal(v.pendingAfter, 0, "a write-off settles the bill like money");
});

test("one tender with no discount writes no split columns", () => {
  // Zeroes must not be stored: a non-null zero reads as a real mixed
  // tender to the order page and prints a ₹0 breakdown.
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 400,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 400,
      split: { cashAmount: 400, upiAmount: 0 },
    }),
  );
  assert.deepEqual(v.split, {
    splitCashAmount: null,
    splitUpiAmount: null,
    splitDiscountAmount: null,
  });
});

test("passing null clears a split back to single-method", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      split: null,
    }),
  );
  assert.equal(v.splitChanged, true);
  assert.equal(v.splitNote, "split cleared");
  assert.deepEqual(v.split, {
    splitCashAmount: null,
    splitUpiAmount: null,
    splitDiscountAmount: null,
  });
  assert.equal(v.amount, 993, "clearing the split leaves the amount alone");
});

test("clearing a split that was never there is not a change", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 800,
      settledLater: 0,
      prev: SINGLE_PREV,
      split: null,
    }),
  );
  assert.equal(v.splitChanged, false);
  assert.equal(v.split, null);
});

test("restating the same split is not reported as a change", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 993,
      split: { cashAmount: 285, upiAmount: 708 },
    }),
  );
  assert.equal(v.amountChanged, false);
  assert.equal(v.splitChanged, false);
  assert.equal(v.splitNote, null);
});

// ── status follows the money ─────────────────────────────────────

test("status is derived from the figures, not asserted", () => {
  assert.equal(statusForCapture(1000, 0, 0), "PENDING");
  assert.equal(statusForCapture(1000, 400, 0), "PARTIAL");
  assert.equal(statusForCapture(1000, 400, 600), "COMPLETED");
  assert.equal(statusForCapture(1000, 1000, 0), "COMPLETED");
});

test("correcting the capture down to zero reopens the whole bill", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 0,
      split: null,
    }),
  );
  assert.equal(v.pendingAfter, 1073);
  assert.equal(v.status, "PENDING");
});

// ── float hygiene ────────────────────────────────────────────────

test("rupee arithmetic does not leak float dust", () => {
  // 1073.3 - 993.2 is 80.10000000000002 in IEEE754.
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 1073.3,
      settledLater: 0,
      prev: SINGLE_PREV,
      amount: 993.2,
    }),
  );
  assert.equal(v.pendingAfter, 80.1);
});

test("a split of thirds within a paisa is accepted", () => {
  const v = ok(
    resolveCaptureEdit({
      totalAmount: 100,
      settledLater: 0,
      prev: SPLIT_PREV,
      amount: 100,
      split: { cashAmount: 33.33, upiAmount: 33.33, discountAmount: 33.34 },
    }),
  );
  assert.equal(v.pendingAfter, 0);
});

// ── settlement instalments ───────────────────────────────────────

function sOk(r: ReturnType<typeof resolveSettlementEdit>) {
  assert.equal(r.ok, true, r.ok ? "" : `unexpected refusal: ${r.error}`);
  if (!r.ok) throw new Error("unreachable");
  return r.value;
}

function sErr(r: ReturnType<typeof resolveSettlementEdit>) {
  assert.equal(r.ok, false, "expected a refusal");
  if (r.ok) throw new Error("unreachable");
  return r.error;
}

test("an instalment's cash and UPI ARE its amount", () => {
  const v = sOk(
    resolveSettlementEdit({
      totalAmount: 1073,
      counterCaptured: 913,
      otherSettlements: 0,
      cashAmount: 60,
      upiAmount: 100,
    }),
  );
  assert.equal(v.amount, 160);
  assert.equal(v.method, "UPI_QR", "dominant slice wins the label");
  assert.equal(v.dueAfter, 0);
});

test("an instalment cannot be corrected above what is unaccounted for", () => {
  // The back door this guard closes: settleCafeOrderDue refuses an
  // overpaying instalment, so without the same rule on the edit path
  // you could record ₹80 and then edit it to ₹800.
  const e = sErr(
    resolveSettlementEdit({
      totalAmount: 1073,
      counterCaptured: 993,
      otherSettlements: 0,
      cashAmount: 800,
      upiAmount: 0,
    }),
  );
  assert.match(e, /more than the ₹80 still unaccounted for/);
});

test("the other instalments on the order are part of the ceiling", () => {
  const e = sErr(
    resolveSettlementEdit({
      totalAmount: 1073,
      counterCaptured: 913,
      otherSettlements: 100,
      cashAmount: 100,
      upiAmount: 0,
    }),
  );
  assert.match(e, /more than the ₹60 still unaccounted for/);
});

test("a zero instalment is refused, and points at delete", () => {
  assert.match(
    sErr(
      resolveSettlementEdit({
        totalAmount: 1073,
        counterCaptured: 913,
        otherSettlements: 0,
        cashAmount: 0,
        upiAmount: 0,
      }),
    ),
    /delete it/,
  );
});
