/**
 * MIRROR of web's `lib/cafe-capture.ts` — keep the two IN SYNC.
 * `tests/cafe-capture.parity.test.ts` runs both copies over the same
 * inputs and fails the build if they disagree, so a change here that
 * is not made there (or the reverse) does not reach production.
 *
 * It exists as a copy rather than an import because apps/mobile is its
 * own package and cannot reach into the web tree. The alternative —
 * the app guessing at the arithmetic while the server does it properly
 * — is how a counter staffer ends up reading one pending figure on the
 * phone and another on the laptop for the same order.
 *
 * The rules for correcting what a cafe order's counter payment
 * captured.
 *
 * Three figures describe a cafe order's money and they are easy to
 * confuse:
 *
 *   order.totalAmount       the bill
 *   CafePayment.amount      what the COUNTER took, on the day it took
 *                           it. On a part-paid order this is less than
 *                           the bill; the gap is what shows as pending.
 *   CafeOrderSettlement[]   instalments that arrived later, each with
 *                           its own date, because cafe revenue is
 *                           cash-basis.
 *
 * `pending` is always derived from the three — never stored — so it
 * cannot drift when an order is edited.
 *
 * The invariant the till reports depend on: when a payment carries a
 * split, cash + UPI + discount equals CafePayment.amount. The
 * collections tally in `actions/admin-collections.ts` reads
 * splitCashAmount / splitUpiAmount straight out as the day's cash and
 * online takings, so slices that disagree with the amount report money
 * the venue never held. That is why a correction to the amount must
 * re-state the slices rather than leave them behind.
 */

export type CaptureStatus = "PENDING" | "PARTIAL" | "COMPLETED";

export interface CaptureSplit {
  cashAmount?: number;
  upiAmount?: number;
  discountAmount?: number;
}

export interface PrevCapture {
  amount: number;
  splitCashAmount: number | null;
  splitUpiAmount: number | null;
  splitDiscountAmount: number | null;
}

export interface CaptureEdit {
  totalAmount: number;
  /** Sum of settlement rows already recorded against the order. */
  settledLater: number;
  prev: PrevCapture;
  /** Omitted = leave the captured figure alone. */
  amount?: number;
  /** Omitted = leave the slices alone. `null` = clear back to single-method. */
  split?: CaptureSplit | null;
}

export interface CaptureResolved {
  amount: number;
  amountChanged: boolean;
  /** `null` when no split columns should be written at all. */
  split:
    | {
        splitCashAmount: number | null;
        splitUpiAmount: number | null;
        splitDiscountAmount: number | null;
      }
    | null;
  splitChanged: boolean;
  /** Human-readable "Cash ₹x → ₹y, …", or null when nothing moved. */
  splitNote: string | null;
  pendingAfter: number;
  status: CaptureStatus;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Still owed once the counter figure and the later instalments are in. */
export function pendingAfterCapture(
  totalAmount: number,
  captured: number,
  settledLater: number,
): number {
  return Math.max(0, round2(totalAmount - captured - settledLater));
}

/**
 * What the payment status should be for a given set of figures.
 * REFUNDED / FAILED are deliberately not derivable — they are
 * statements about the transaction, not about the arithmetic, so the
 * admin sets those by hand.
 */
export function statusForCapture(
  totalAmount: number,
  captured: number,
  settledLater: number,
): CaptureStatus {
  if (captured <= 0.01) return "PENDING";
  return pendingAfterCapture(totalAmount, captured, settledLater) > 0.01
    ? "PARTIAL"
    : "COMPLETED";
}

/**
 * Whether a payment in this status contributes to what has been
 * captured. Mirrors `capturedFrom` in actions/admin-cafe-due.ts: a
 * PENDING row is an expectation, not a receipt, and REFUNDED /
 * FAILED money is not the venue's. Exported so the admin form's
 * "pending after save" preview agrees with the panel it will update.
 */
export function countsAsCaptured(status: string): boolean {
  return status === "COMPLETED" || status === "PARTIAL";
}

export function hasSplit(prev: PrevCapture): boolean {
  return (
    prev.splitCashAmount !== null ||
    prev.splitUpiAmount !== null ||
    prev.splitDiscountAmount !== null
  );
}

/**
 * Validate and resolve an edit to the counter capture.
 *
 * Returns the exact column values to write, or the message to show
 * the admin. Callers must not write any of these columns on an error.
 */
export function resolveCaptureEdit(
  edit: CaptureEdit,
): { ok: true; value: CaptureResolved } | { ok: false; error: string } {
  const { totalAmount, prev } = edit;
  const settledLater = round2(Math.max(0, edit.settledLater));

  if (edit.amount !== undefined && !Number.isFinite(edit.amount)) {
    return { ok: false, error: "Enter a valid captured amount" };
  }
  if (edit.amount !== undefined && edit.amount < 0) {
    return { ok: false, error: "Payment amount cannot be negative" };
  }

  const amount = edit.amount !== undefined ? round2(edit.amount) : prev.amount;
  const amountChanged = edit.amount !== undefined && amount !== prev.amount;

  // Counter + later can never exceed the bill. settleCafeOrderDue
  // refuses an overpaying instalment for the same reason; without the
  // mirror of it here, a typo in the amount box invents revenue.
  const ceiling = round2(totalAmount - settledLater);
  if (amountChanged && amount - ceiling > 0.01) {
    return {
      ok: false,
      error:
        settledLater > 0
          ? `Counter amount cannot exceed ₹${ceiling} — the bill is ₹${totalAmount} and ₹${settledLater} has already been settled later`
          : `Counter amount cannot exceed the order total ₹${totalAmount}`,
    };
  }

  const prevCash = prev.splitCashAmount ?? 0;
  const prevUpi = prev.splitUpiAmount ?? 0;
  const prevDiscount = prev.splitDiscountAmount ?? 0;
  const had = hasSplit(prev);

  let split: CaptureResolved["split"] = null;
  let splitChanged = false;
  let splitNote: string | null = null;

  if (edit.split === null) {
    if (had) {
      split = {
        splitCashAmount: null,
        splitUpiAmount: null,
        splitDiscountAmount: null,
      };
      splitChanged = true;
      splitNote = "split cleared";
    }
  } else if (edit.split !== undefined) {
    const cash = round2(Math.max(0, edit.split.cashAmount ?? 0));
    const upi = round2(Math.max(0, edit.split.upiAmount ?? 0));
    const discount = round2(Math.max(0, edit.split.discountAmount ?? 0));
    if (![cash, upi, discount].every(Number.isFinite)) {
      return { ok: false, error: "Enter valid cash / UPI / discount amounts" };
    }
    const sum = round2(cash + upi + discount);

    if (Math.abs(sum - amount) > 0.01) {
      return {
        ok: false,
        error: `Cash + UPI + discount must add up to the captured ₹${amount} (got ₹${sum})`,
      };
    }
    if (amount > 0.01 && cash + upi <= 0) {
      return {
        ok: false,
        error:
          "At least one of cash or UPI must be positive — an all-discount collection is refund-shaped",
      };
    }

    // All-zero slices mean "no split", not "a mixed tender of
    // nothing": a non-null zero reads as a real mixed payment to the
    // order page and prints a ₹0 breakdown for money nobody tendered.
    const isMixed = (cash > 0 && upi > 0) || discount > 0;
    split = {
      splitCashAmount: isMixed ? cash : null,
      splitUpiAmount: isMixed ? upi : null,
      splitDiscountAmount: isMixed && discount > 0 ? discount : null,
    };
    splitChanged =
      cash !== prevCash || upi !== prevUpi || discount !== prevDiscount;
    if (splitChanged) {
      splitNote = `split Cash ₹${prevCash} → ₹${cash}, UPI ₹${prevUpi} → ₹${upi}, Discount ₹${prevDiscount} → ₹${discount}`;
    }
  } else if (had && amountChanged) {
    // Moving the captured figure without re-stating the slices leaves
    // the two disagreeing, and the collections report believes the
    // slices. Refuse rather than guess which slice absorbed the change.
    return {
      ok: false,
      error:
        "This payment was collected as a split — re-enter the cash / UPI / discount breakdown so it still adds up to the new amount",
    };
  }

  return {
    ok: true,
    value: {
      amount,
      amountChanged,
      split,
      splitChanged,
      splitNote,
      pendingAfter: pendingAfterCapture(totalAmount, amount, settledLater),
      status: statusForCapture(totalAmount, amount, settledLater),
    },
  };
}

// ── Settlement instalments ───────────────────────────────────────
//
// A settlement is money that arrived AFTER the counter sale, on its
// own date. Correcting one is the same class of problem as correcting
// the counter capture, with one extra constraint: the instalment's
// slices are all money (there is no discount slice — a write-off is
// not something a customer hands over later), so cash + UPI IS the
// amount rather than adding up to it.

export interface SettlementEdit {
  totalAmount: number;
  /** What the counter took, if its status counts (see countsAsCaptured). */
  counterCaptured: number;
  /** Every OTHER settlement on the order — this one excluded. */
  otherSettlements: number;
  cashAmount: number;
  upiAmount: number;
}

export interface SettlementResolved {
  amount: number;
  cashAmount: number;
  upiAmount: number;
  /** Dominant slice, for at-a-glance display. Matches settleCafeOrderDue. */
  method: "CASH" | "UPI_QR";
  /** Still owed once this instalment is what it is about to become. */
  dueAfter: number;
}

/**
 * Validate and resolve an edit to one instalment.
 *
 * The ceiling is the whole point: counter + every instalment can never
 * exceed the bill. `settleCafeOrderDue` enforces it when money is
 * first recorded; without the same rule on the edit path, correcting
 * an instalment upward is a back door to booking revenue the venue
 * never received.
 */
export function resolveSettlementEdit(
  edit: SettlementEdit,
): { ok: true; value: SettlementResolved } | { ok: false; error: string } {
  const cash = round2(Math.max(0, edit.cashAmount || 0));
  const upi = round2(Math.max(0, edit.upiAmount || 0));
  if (![cash, upi].every(Number.isFinite)) {
    return { ok: false, error: "Enter a valid cash or UPI amount" };
  }
  const amount = round2(cash + upi);
  if (amount <= 0) {
    return {
      ok: false,
      error: "Enter a cash or UPI amount — to remove the instalment, delete it",
    };
  }

  const alreadyCounted = round2(
    Math.max(0, edit.counterCaptured) + Math.max(0, edit.otherSettlements),
  );
  const headroom = round2(edit.totalAmount - alreadyCounted);
  if (amount - headroom > 0.01) {
    return {
      ok: false,
      error: `That is more than the ₹${headroom} still unaccounted for on this ₹${edit.totalAmount} order`,
    };
  }

  return {
    ok: true,
    value: {
      amount,
      cashAmount: cash,
      upiAmount: upi,
      method: upi > cash ? "UPI_QR" : "CASH",
      dueAfter: Math.max(0, round2(headroom - amount)),
    },
  };
}
