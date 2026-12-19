/**
 * Whether a re-attributed venue collection may be saved, and if not, why.
 *
 * Split out of the button so the decision can be tested. It was not
 * testable while it lived inside the component, and it was wrong in a
 * way nobody could see: Save sat disabled with no reason given, so a
 * correct rule read on screen as a broken screen.
 *
 * The rule itself is unchanged and is not negotiable. Cash + UPI +
 * Discount must equal what the booking says was collected at the venue.
 * Every one of those three is a place the money went, so if they do not
 * add up to what came in, Payment.amount, Booking.totalAmount and the
 * day's collection stop agreeing with each other. What changed is that
 * the rule now says its name.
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
  /** Positive when less was entered than the booking says was collected. */
  shortfall: number;
  canSubmit: boolean;
  /** Why Save is off, or null when it is on. */
  reason: string | null;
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
  const shortfall = input.venueTotal - sum;
  const changed =
    cashN !== input.initialCash ||
    upiN !== input.initialUpi ||
    discountN !== input.initialDiscount;

  const reason = !cash.valid || !upi.valid || !discount.valid
    ? "Enter whole rupee amounts, or leave a box empty for zero."
    : cashN + upiN === 0
    ? "Enter at least one collected amount."
    : shortfall > 0
    ? `${rs(shortfall)} short of the ${rs(input.venueTotal)} this booking says was collected.`
    : shortfall < 0
    ? `${rs(-shortfall)} more than the ${rs(input.venueTotal)} this booking says was collected.`
    : !changed
    ? "Nothing has changed yet."
    : null;

  return { cashN, upiN, discountN, sum, shortfall, canSubmit: reason === null, reason };
}
