"use client";

import { useEffect, useState } from "react";
import { updateCafePayment } from "@/actions/admin-cafe-orders";
import {
  countsAsCaptured,
  pendingAfterCapture,
  round2 as r2,
  statusForCapture,
} from "@/lib/cafe-capture";
import { Loader2, X } from "lucide-react";

/**
 * Edit Cafe Payment modal — the correction tool for money already
 * recorded against an order.
 *
 * The field that matters is "Collected at the counter": what was
 * actually taken, which is NOT the order total on a part-paid order.
 * Ring up ₹993 when it was really ₹913 and the order shows ₹80
 * pending when ₹160 is owed; this is where that gets fixed, and the
 * modal shows the resulting pending figure live so the admin is
 * correcting a number they can see rather than one they infer.
 *
 * Amount and split are edited together on purpose. admin-collections
 * reads splitCashAmount / splitUpiAmount straight out as the day's
 * cash and online takings, so a split left over from the old amount
 * would quietly misreport the till. The server refuses the pair when
 * they disagree; this form stops it getting that far.
 */

type Method = "CASH" | "UPI_QR" | "RAZORPAY" | "PHONEPE" | "FREE";
type Status =
  | "PENDING"
  | "PARTIAL"
  | "COMPLETED"
  | "REFUNDED"
  | "FAILED";

const METHOD_LABEL: Record<Method, string> = {
  CASH: "Cash",
  UPI_QR: "UPI QR",
  RAZORPAY: "Razorpay",
  PHONEPE: "PhonePe",
  FREE: "Free",
};

const STATUS_LABEL: Record<Status, string> = {
  PENDING: "Pending",
  PARTIAL: "Partial",
  COMPLETED: "Completed",
  REFUNDED: "Refunded",
  FAILED: "Failed",
};

interface EditCafePaymentModalProps {
  orderId: string;
  current: {
    method: Method;
    status: Status;
    /** Taken at the counter. On a part-paid order this is LESS than
     *  the order total — that gap is what shows as pending. */
    amount: number;
    splitCashAmount: number | null;
    splitUpiAmount: number | null;
    splitDiscountAmount: number | null;
    razorpayPaymentId: string | null;
    utrNumber: string | null;
  };
  totalAmount: number;
  /** Instalments recorded after the counter sale. They cap how much
   *  the counter figure can be raised to, and they count towards the
   *  pending figure this modal previews. */
  collectedLater?: number;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function EditCafePaymentModal({
  orderId,
  current,
  totalAmount,
  collectedLater = 0,
  isOpen,
  onClose,
  onSuccess,
}: EditCafePaymentModalProps) {
  const hadSplit =
    current.splitCashAmount !== null ||
    current.splitUpiAmount !== null ||
    current.splitDiscountAmount !== null;

  const [method, setMethod] = useState<Method>(current.method);
  const [status, setStatus] = useState<Status>(current.status);
  // Seeded from what was CAPTURED, not from the order total. Seeding
  // it with the total was a live money bug: opening this modal on a
  // part-paid order and pressing Save rewrote ₹993 to ₹1,073 and the
  // ₹80 still owed simply vanished.
  const [capturedStr, setCapturedStr] = useState(String(current.amount));
  const [cashStr, setCashStr] = useState("");
  const [upiStr, setUpiStr] = useState("");
  const [discountStr, setDiscountStr] = useState("");
  const [razorpayId, setRazorpayId] = useState(current.razorpayPaymentId ?? "");
  const [utr, setUtr] = useState(current.utrNumber ?? "");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once the admin picks a status by hand, stop steering it for them.
  const [statusTouched, setStatusTouched] = useState(false);
  // Lets a payment recorded as one tender be re-stated as a split —
  // "it went down as all cash, half of it was actually UPI".
  const [splitShown, setSplitShown] = useState(false);

  // Re-seed every time the modal reopens so a closed-and-reopened
  // edit doesn't carry stale typed values from the previous session.
  useEffect(() => {
    if (!isOpen) return;
    setMethod(current.method);
    setStatus(current.status);
    setCapturedStr(String(current.amount));
    setCashStr(current.splitCashAmount != null ? String(current.splitCashAmount) : "");
    setUpiStr(current.splitUpiAmount != null ? String(current.splitUpiAmount) : "");
    setDiscountStr(
      current.splitDiscountAmount != null && current.splitDiscountAmount > 0
        ? String(current.splitDiscountAmount)
        : "",
    );
    setRazorpayId(current.razorpayPaymentId ?? "");
    setUtr(current.utrNumber ?? "");
    setNote("");
    setError(null);
    setStatusTouched(false);
    setSplitShown(false);
  }, [isOpen, current]);

  if (!isOpen) return null;

  const parsedCaptured = Number(capturedStr);
  const capturedValid =
    capturedStr.trim() !== "" &&
    Number.isFinite(parsedCaptured) &&
    parsedCaptured >= 0;
  const captured = capturedValid ? r2(parsedCaptured) : 0;

  // Counter + later can never exceed the bill — the same ceiling the
  // settlement path enforces, previewed here so the admin sees it
  // before the server says no.
  const ceiling = r2(totalAmount - collectedLater);
  const overCeiling = capturedValid && captured - ceiling > 0.01;

  const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
  const cashN = num(cashStr);
  const upiN = num(upiStr);
  const discountN = num(discountStr);
  const sliceNumbersValid = [cashN, upiN, discountN].every(
    (n) => Number.isFinite(n) && n >= 0,
  );
  const sliceSum = r2(cashN + upiN + discountN);
  // A split has to be re-stated whenever one already existed, because
  // the server refuses an amount that no longer matches its slices.
  const splitRequired =
    hadSplit || splitShown || cashN > 0 || upiN > 0 || discountN > 0;
  const unallocated = r2(captured - sliceSum);
  const splitBalances = !splitRequired || Math.abs(unallocated) < 0.01;
  const splitHasMoney = !splitRequired || captured <= 0.01 || cashN + upiN > 0;

  // What the order will owe once this is saved. The number the admin
  // is actually reasoning about, so show it rather than make them
  // subtract in their head. Same helpers the server uses, so the
  // preview cannot disagree with what gets written.
  // A PENDING / REFUNDED / FAILED row contributes nothing to what has
  // been captured — the due panel reads it that way, so the preview
  // must too, or marking a collected payment FAILED would preview an
  // unchanged balance and then reopen the whole bill on save.
  const countedCapture = countsAsCaptured(status) ? captured : 0;
  const pendingAfter = pendingAfterCapture(
    totalAmount,
    countedCapture,
    collectedLater,
  );

  // Status follows the money unless the admin says otherwise.
  const derivedStatus: Status = statusForCapture(
    totalAmount,
    captured,
    collectedLater,
  );
  const statusMismatch =
    !statusTouched &&
    status !== derivedStatus &&
    status !== "REFUNDED" &&
    status !== "FAILED";

  const canSave =
    capturedValid &&
    !overCeiling &&
    sliceNumbersValid &&
    splitBalances &&
    splitHasMoney &&
    !saving;

  function openSplit() {
    // Seed the whole captured amount onto the method already on the
    // payment, so the admin moves money out of it rather than typing
    // the breakdown from scratch.
    if (method === "UPI_QR" || method === "RAZORPAY" || method === "PHONEPE") {
      setUpiStr(String(captured));
      setCashStr("");
    } else {
      setCashStr(String(captured));
      setUpiStr("");
    }
    setDiscountStr("");
    setSplitShown(true);
  }

  function closeSplit() {
    setCashStr("");
    setUpiStr("");
    setDiscountStr("");
    setSplitShown(false);
  }

  function applyUnallocated(target: "cash" | "upi") {
    const add = unallocated;
    if (target === "cash") setCashStr(String(r2(Math.max(0, cashN + add))));
    else setUpiStr(String(r2(Math.max(0, upiN + add))));
  }

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);

    // Only include fields whose final value differs from current.
    // Note is always sent if the admin typed something.
    const patch: Parameters<typeof updateCafePayment>[1] = {};
    if (method !== current.method) patch.method = method;
    if (status !== current.status) patch.status = status;
    patch.amount = captured;
    // Send the slices whenever this payment is split-shaped, so the
    // amount and its breakdown always move together. Clearing every
    // box on a previously-split payment sends null = "back to a
    // single-method collection".
    if (splitRequired) {
      patch.split = {
        cashAmount: cashN,
        upiAmount: upiN,
        discountAmount: discountN,
      };
    } else if (hadSplit) {
      patch.split = null;
    }
    if (razorpayId !== (current.razorpayPaymentId ?? "")) {
      // Server treats undefined as "leave alone" and null as
      // "clear". Empty string → null so a deliberate blank clears
      // the gateway ref instead of leaving it.
      //
      // This used to write the Razorpay id into `utrNumber`, which
      // the next line then overwrote — so editing the gateway id was
      // a no-op at best and clobbered the UTR at worst.
      patch.razorpayPaymentId = razorpayId.trim() || null;
    }
    if (utr !== (current.utrNumber ?? "")) {
      patch.utrNumber = utr.trim() || null;
    }
    if (note.trim().length > 0) {
      patch.refundReason = note.trim();
    }

    const result = await updateCafePayment(orderId, patch);
    setSaving(false);
    if (result.success) {
      onSuccess();
    } else {
      setError(result.error || "Failed to save");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        aria-hidden
      />
      <div
        className="relative w-full max-w-lg rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Edit Payment</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-300"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 max-h-[70vh] overflow-y-auto">
          {/* Method */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Method
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(["CASH", "UPI_QR", "RAZORPAY", "PHONEPE", "FREE"] as Method[]).map(
                (m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMethod(m)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      method === m
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-800"
                    }`}
                  >
                    {METHOD_LABEL[m]}
                  </button>
                ),
              )}
            </div>
          </div>

          {/* Status */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Status
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(["PENDING", "PARTIAL", "COMPLETED", "REFUNDED", "FAILED"] as Status[]).map(
                (s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setStatus(s);
                      setStatusTouched(true);
                    }}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      status === s
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:bg-zinc-800"
                    }`}
                  >
                    {STATUS_LABEL[s]}
                  </button>
                ),
              )}
            </div>
          </div>

          {/* Collected at the counter + its breakdown + the pending
              figure that falls out of them. Grouped in one block
              because they are one decision: "how much did we
              actually take, and how". */}
          <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Collected at the counter (₹)
              </label>
              <input
                type="number"
                min={0}
                step={0.01}
                value={capturedStr}
                onChange={(e) => setCapturedStr(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
              {!capturedValid && (
                <p className="text-xs text-red-400">
                  Enter a non-negative number.
                </p>
              )}
              {overCeiling && (
                <p className="text-xs text-red-400">
                  Cannot exceed {inr(ceiling)}
                  {collectedLater > 0
                    ? ` — bill ${inr(totalAmount)} less ${inr(collectedLater)} already settled later`
                    : " — the order total"}
                  .
                </p>
              )}
            </div>

            {/* Breakdown. Hidden for a plain single-method collection
                — one number needs one box — but reachable, because
                "it went down as all cash and half was UPI" is a real
                correction. */}
            {!splitRequired && (
              <button
                type="button"
                onClick={openSplit}
                disabled={!capturedValid || captured <= 0.01}
                className="w-full rounded-lg border border-zinc-700 px-3 py-2 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
              >
                Split this across cash / UPI / discount
              </button>
            )}
            {splitRequired && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                    Collected as
                  </label>
                  {!hadSplit && (
                    <button
                      type="button"
                      onClick={closeSplit}
                      className="text-[11px] text-zinc-500 underline hover:text-zinc-300"
                    >
                      Not a split
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "Cash", value: cashStr, set: setCashStr },
                    { label: "UPI", value: upiStr, set: setUpiStr },
                    { label: "Discount", value: discountStr, set: setDiscountStr },
                  ].map((f) => (
                    <div key={f.label} className="space-y-1">
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500">
                        {f.label}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        value={f.value}
                        onChange={(e) => f.set(e.target.value)}
                        placeholder="0"
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1.5 text-sm text-white focus:border-emerald-400 focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
                {!splitBalances ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2">
                    <span className="text-[11px] text-amber-300">
                      {unallocated > 0
                        ? `${inr(unallocated)} of the collected amount is unaccounted for`
                        : `${inr(Math.abs(unallocated))} more than was collected`}
                    </span>
                    <button
                      type="button"
                      onClick={() => applyUnallocated("cash")}
                      className="rounded-md border border-amber-500/40 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                    >
                      {unallocated > 0 ? "Add to cash" : "Take from cash"}
                    </button>
                    <button
                      type="button"
                      onClick={() => applyUnallocated("upi")}
                      className="rounded-md border border-amber-500/40 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                    >
                      {unallocated > 0 ? "Add to UPI" : "Take from UPI"}
                    </button>
                  </div>
                ) : !splitHasMoney ? (
                  <p className="text-xs text-red-400">
                    Cash or UPI must carry some of it — an all-discount
                    collection is refund-shaped.
                  </p>
                ) : (
                  <p className="text-[11px] text-zinc-500">
                    Adds up to {inr(sliceSum)}.
                  </p>
                )}
              </div>
            )}

            {/* The figure the admin came here to change. */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2">
              <div className="text-[11px] leading-tight text-zinc-500">
                <div>Order total {inr(totalAmount)}</div>
                {collectedLater > 0 && (
                  <div>{inr(collectedLater)} settled later</div>
                )}
              </div>
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Pending after save
                </div>
                <div
                  className={`text-lg font-bold ${
                    pendingAfter > 0.01 ? "text-amber-400" : "text-emerald-400"
                  }`}
                >
                  {inr(pendingAfter)}
                </div>
              </div>
            </div>

            {statusMismatch && (
              <button
                type="button"
                onClick={() => {
                  setStatus(derivedStatus);
                  setStatusTouched(true);
                }}
                className="w-full rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-left text-[11px] text-sky-200 hover:bg-sky-500/20"
              >
                That makes this a <strong>{STATUS_LABEL[derivedStatus]}</strong>{" "}
                payment, but the status above says {STATUS_LABEL[status]}. Tap to
                set it to {STATUS_LABEL[derivedStatus]}.
              </button>
            )}
          </div>

          {/* Gateway IDs — only relevant for the matching method */}
          {(method === "RAZORPAY" || current.razorpayPaymentId) && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                Razorpay payment ID
              </label>
              <input
                type="text"
                value={razorpayId}
                onChange={(e) => setRazorpayId(e.target.value)}
                placeholder="pay_…"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
          )}
          {(method === "UPI_QR" || current.utrNumber) && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                UTR / reference
              </label>
              <input
                type="text"
                value={utr}
                onChange={(e) => setUtr(e.target.value)}
                placeholder="12-digit UTR"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>
          )}

          {/* Audit note */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium uppercase tracking-wider text-zinc-400">
              Note (optional)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. customer paid via Razorpay, gateway callback failed, recorded manually"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-400 hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Payment
          </button>
        </div>
      </div>
    </div>
  );
}
