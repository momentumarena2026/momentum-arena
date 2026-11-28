/**
 * Parity suite for the cafe counter-capture rules.
 *
 * `lib/cafe-capture.ts` and `apps/mobile/src/lib/cafe-capture.ts` are a
 * declared mirrored pair: the web Edit Payment form and the app's one
 * must preview the SAME pending figure and refuse the SAME edits, or a
 * staffer correcting an order sees one answer on the laptop and another
 * on the phone for the same money. CLAUDE.md requires a parity test per
 * mirrored pair; this is that pair's.
 *
 * The behaviour itself is pinned by `tests/cafe-capture.test.ts` against
 * the web copy. This file only asserts the two copies agree — including
 * on the exact refusal text, because that text is what the admin acts
 * on, and "must add up to the captured ₹913" differing by a rupee
 * between surfaces is a support call.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  pendingAfterCapture as webPending,
  resolveCaptureEdit as webResolve,
  statusForCapture as webStatus,
  countsAsCaptured as webCounts,
  resolveSettlementEdit as webSettlement,
  type PrevCapture as WebPrev,
} from "../lib/cafe-capture";
import {
  pendingAfterCapture as mobPending,
  resolveCaptureEdit as mobResolve,
  statusForCapture as mobStatus,
  countsAsCaptured as mobCounts,
  resolveSettlementEdit as mobSettlement,
  type PrevCapture as MobPrev,
} from "../apps/mobile/src/lib/cafe-capture";

/** Prior states an order can actually be in. */
function* priors(): Generator<WebPrev & MobPrev> {
  // Single tender.
  for (const amount of [0, 20, 500, 993, 1073]) {
    yield {
      amount,
      splitCashAmount: null,
      splitUpiAmount: null,
      splitDiscountAmount: null,
    };
  }
  // Mixed tender, including one carrying a write-off.
  yield {
    amount: 993,
    splitCashAmount: 285,
    splitUpiAmount: 708,
    splitDiscountAmount: null,
  };
  yield {
    amount: 1000,
    splitCashAmount: 400,
    splitUpiAmount: 500,
    splitDiscountAmount: 100,
  };
}

/** Edits an admin can type, valid and not. */
function* edits(): Generator<{
  amount?: number;
  split?: { cashAmount?: number; upiAmount?: number; discountAmount?: number } | null;
}> {
  yield {};
  yield { split: null };
  for (const amount of [-5, 0, 80, 913, 993, 1073, 1200, 1073.3]) {
    yield { amount };
    yield { amount, split: null };
    yield { amount, split: { cashAmount: amount } };
    yield { amount, split: { upiAmount: amount } };
    yield { amount, split: { cashAmount: 285, upiAmount: amount - 285 } };
    yield { amount, split: { discountAmount: amount } };
    yield {
      amount,
      split: { cashAmount: 100, upiAmount: 100, discountAmount: 100 },
    };
  }
}

test("both copies resolve every edit identically", () => {
  let checked = 0;
  for (const totalAmount of [0, 100, 1000, 1073, 1073.3]) {
    for (const settledLater of [0, 80, 1073]) {
      for (const prev of priors()) {
        for (const edit of edits()) {
          const input = { totalAmount, settledLater, prev, ...edit };
          const w = webResolve({ ...input });
          const m = mobResolve({ ...input });
          assert.deepEqual(
            m,
            w,
            `diverged for ${JSON.stringify(input)}\nweb: ${JSON.stringify(w)}\nmobile: ${JSON.stringify(m)}`,
          );
          checked++;
        }
      }
    }
  }
  // Guard against a refactor that silently empties the generators and
  // leaves a suite that passes by checking nothing.
  assert.ok(checked > 1000, `expected a real sweep, ran ${checked}`);
});

test("both copies derive the same pending figure and status", () => {
  for (const total of [0, 100, 1073, 1073.3]) {
    for (const captured of [0, 0.01, 80, 993, 1073, 2000]) {
      for (const later of [0, 80, 1073]) {
        assert.equal(
          mobPending(total, captured, later),
          webPending(total, captured, later),
          `pending diverged for ${total}/${captured}/${later}`,
        );
        assert.equal(
          mobStatus(total, captured, later),
          webStatus(total, captured, later),
          `status diverged for ${total}/${captured}/${later}`,
        );
      }
    }
  }
});

test("both copies agree on which statuses count as captured", () => {
  for (const s of [
    "PENDING",
    "PARTIAL",
    "COMPLETED",
    "REFUNDED",
    "FAILED",
    "nonsense",
  ]) {
    assert.equal(mobCounts(s), webCounts(s), `counts-as-captured diverged for ${s}`);
  }
});

test("both copies resolve every settlement edit identically", () => {
  let checked = 0;
  for (const totalAmount of [0, 100, 1073, 1073.3]) {
    for (const counterCaptured of [0, 80, 993, 1073]) {
      for (const otherSettlements of [0, 40, 80, 1073]) {
        for (const cashAmount of [-5, 0, 0.01, 40, 80, 993, 2000]) {
          for (const upiAmount of [0, 40, 80.05]) {
            const input = {
              totalAmount,
              counterCaptured,
              otherSettlements,
              cashAmount,
              upiAmount,
            };
            assert.deepEqual(
              mobSettlement({ ...input }),
              webSettlement({ ...input }),
              `diverged for ${JSON.stringify(input)}`,
            );
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 500, `expected a real sweep, ran ${checked}`);
});
