/**
 * Whether a re-attributed venue collection may be saved, and if not, why.
 *
 * Split out of the button so the decision can be tested. It was not
 * testable while it lived inside the component, and it was wrong in a
 * way nobody could see from outside: Save sat disabled with no reason
 * given, so a correct refusal read on screen as a broken screen.
 *
 * THE SHORTFALL IS THE WHOLE POINT. The form used to demand that Cash +
 * UPI + Discount equal what the booking said was collected, which made
 * the commonest correction of all impossible to enter: "I marked ₹2,000
 * collected, but only ₹1,800 came in." There was no way to say that. A
 * shortfall has two honest meanings and the form offered neither:
 *
 *   - the customer still owes it, which is the default here, because
 *     the conservative reading never silently loses a receivable; or
 *   - the venue let them off it, which lowers the booking total and is
 *     a deliberate, one-tap opt-in.
 *
 * Only OVER-counting is refused outright. Saying more was collected
 * than the booking is worth is not a correction, it is a typo, and
 * there is nowhere honest for the extra to go.
 */
export type SplitInput = {
  cashStr: string;
  upiStr: string;
  discountStr: string;
  venueTotal: number;
  initialCash: number;
  initialUpi: number;
  initialDiscount: number;
};

export type SplitVerdict = {
  cashN: number;
  upiN: number;
  discountN: number;
  sum: number;
  /** What stays owed after this split. Zero when it all adds up. */
  outstanding: number;
  canSubmit: boolean;
  /** Why Save is off, or null when it is on. */
  reason: string | null;
  /** What saving will do, when that is not obvious. Shown while enabled. */
  consequence: string | null;
};

/**
 * An empty box means zero, in every column.
 *
 * It already did for Discount, but an empty Cash or UPI box counted as
 * INVALID, so Save went dead the moment a field was cleared in order to
 * retype it — the same silent refusal, met on the way to every edit.
 * The all-empty case is still refused, by the rule below that asks for
 * at least one collected amount.
 */
function read(raw: string): { n: number; valid: boolean } {
  if (raw.trim() === "") return { n: 0, valid: true };
  const n = parseInt(raw, 10);
  return { n: isNaN(n) ? 0 : n, valid: !isNaN(n) && n >= 0 };
}

const rs = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function evaluateSplit(input: SplitInput): SplitVerdict {
  const cash = read(input.cashStr);
  const upi = read(input.upiStr);
  const discount = read(input.discountStr);

  const cashN = cash.n;
  const upiN = upi.n;
  const discountN = discount.n;
  const sum = cashN + upiN + discountN;
  const outstanding = Math.max(0, input.venueTotal - sum);
  const changed =
    cashN !== input.initialCash ||
    upiN !== input.initialUpi ||
    discountN !== input.initialDiscount;

  const reason = !cash.valid || !upi.valid || !discount.valid
    ? "Enter whole rupee amounts, or leave a box empty for zero."
    : cashN + upiN === 0
    ? "Enter at least one collected amount."
    : sum > input.venueTotal
    ? `${rs(sum - input.venueTotal)} more than the ${rs(input.venueTotal)} this booking is worth.`
    : !changed
    ? "Nothing has changed yet."
    : null;

  // Say what saving does while it can still be reconsidered. Reopening
  // a balance and writing one off are both quiet consequences of typing
  // a smaller number, and neither should be a surprise afterwards.
  const consequence =
    reason !== null
      ? null
      : outstanding > 0
      ? `${rs(outstanding)} goes back to owed at the venue.`
      : discountN > 0 && discountN !== input.initialDiscount
      ? `Booking total drops to ${rs(input.venueTotal - discountN)} — the venue absorbs ${rs(discountN)}.`
      : null;

  return {
    cashN,
    upiN,
    discountN,
    sum,
    outstanding,
    canSubmit: reason === null,
    reason,
    consequence,
  };
}

// ---------------------------------------------------------------------------
// The server half: what a corrected split does to the money.
// ---------------------------------------------------------------------------

export type SplitCorrection = {
  /** Prior venue legs, as stored. */
  priorCash: number;
  priorUpi: number;
  priorDiscount: number;
  /** The corrected legs. */
  cashAmount: number;
  upiAmount: number;
  discountAmount: number;
  /** The venue's share of the booking (total less any advance). */
  venueTotal: number;
  /** Payment.amount and Booking figures as they stand. */
  paymentAmount: number;
  bookingTotal: number;
  bookingDiscount: number;
};

export type SplitPlan = {
  /** How Payment.amount moves. Only cash and UPI are money that arrived. */
  paymentAmountDelta: number;
  newPaymentAmount: number;
  stillOwed: number;
  status: "PARTIAL" | "COMPLETED";
  newBookingTotal: number;
  newBookingDiscount: number;
  newBookingOriginal: number | null;
  /** Null when the collection is mixed or carries a discount. */
  singleMethod: "CASH" | "UPI_QR" | null;
};

/**
 * Work out a split correction's consequences, apart from a database.
 *
 * Extracted because this is the arithmetic that decides what the books
 * say, and it could not be tested while it was interleaved with the
 * transaction that writes it. The two rules it encodes are the ones
 * worth stating plainly, because they are what keep the figures honest
 * when a correction shrinks a collection:
 *
 *   A DISCOUNT lowers the booking. The venue chose to give it up, so
 *   the booking is worth less and nothing is owed on it.
 *
 *   A SHORTFALL does not. The money simply has not arrived, so the
 *   booking is worth exactly what it was and the gap goes back to
 *   owed. Treating it as a discount — which is all the form allowed
 *   before — writes off a receivable nobody agreed to give up.
 */
export function planSplitCorrection(c: SplitCorrection): SplitPlan {
  const collected = c.cashAmount + c.upiAmount;
  const priorCollected = c.priorCash + c.priorUpi;
  const paymentAmountDelta = collected - priorCollected;

  const stillOwed = Math.max(
    0,
    c.venueTotal - (c.cashAmount + c.upiAmount + c.discountAmount),
  );

  const discountDelta = c.discountAmount - c.priorDiscount;
  const newBookingTotal = c.bookingTotal - discountDelta;
  const newBookingDiscount = c.bookingDiscount + discountDelta;

  return {
    paymentAmountDelta,
    newPaymentAmount: c.paymentAmount + paymentAmountDelta,
    stillOwed,
    status: stillOwed > 0 ? "PARTIAL" : "COMPLETED",
    newBookingTotal,
    newBookingDiscount,
    // Invariant: originalAmount = totalAmount + discountAmount when a
    // discount applies, null when none does. Re-derived rather than
    // preserved, so dropping the discount to zero clears the
    // strike-through pill instead of stranding a stale one.
    newBookingOriginal:
      newBookingDiscount > 0 ? newBookingTotal + newBookingDiscount : null,
    singleMethod:
      c.discountAmount === 0 && c.cashAmount > 0 && c.upiAmount === 0
        ? "CASH"
        : c.discountAmount === 0 && c.upiAmount > 0 && c.cashAmount === 0
        ? "UPI_QR"
        : null,
  };
}
