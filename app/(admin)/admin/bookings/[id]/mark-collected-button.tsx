"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markRemainderCollected } from "@/actions/admin-booking";
import {
  CheckCircle2,
  Loader2,
  Banknote,
  QrCode,
  SplitSquareHorizontal,
  Tag,
  CalendarClock,
} from "lucide-react";

type Mode = "picker" | "split";

/** Today in the browser's timezone — the desk runs on IST. */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

function prettyDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

/**
 * Two-step interaction on the amber partial-payment block of the admin
 * booking detail page:
 *   1. Click "Mark collected at venue" → show method picker (Cash / UPI QR / Split)
 *   2a. Cash or UPI → one-shot markRemainderCollected with the full amount on that side
 *   2b. Split → enter cash + UPI amounts, confirm when they sum to the remainder
 *
 * On success, the parent page's router.refresh() is called so the block
 * flips to the emerald "Paid in Full" state and the list/KPI drop the
 * venue-due figure.
 *
 * The received date sits behind a "Received today · change" link in both
 * modes. Collapsed by default on purpose: almost every collection is
 * recorded the day it happens, and the Cash / UPI buttons above are
 * one-tap controls that must stay one tap. Expanding it back-dates the
 * money to the day it actually changed hands, which is what the
 * collections report and the day's takings then read.
 */
function ReceivedOnRow({
  value,
  onChange,
  expanded,
  onExpand,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  expanded: boolean;
  onExpand: () => void;
  disabled: boolean;
}) {
  const isToday = value === today();
  if (!expanded) {
    return (
      <button
        onClick={onExpand}
        disabled={disabled}
        className="flex w-full items-center justify-center gap-1.5 text-[11px] text-zinc-500 transition-colors hover:text-zinc-300 disabled:opacity-60"
      >
        <CalendarClock className="h-3 w-3" />
        Received {isToday ? "today" : prettyDay(value)}
        <span className="text-zinc-600">· change</span>
      </button>
    );
  }
  return (
    <label className="block space-y-1">
      <span className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
        <CalendarClock className="h-2.5 w-2.5" />
        Received on
      </span>
      <input
        type="date"
        value={value}
        max={today()}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
      />
      {!isToday && (
        <span className="block text-[10px] text-amber-300/90">
          Counts as collected on {prettyDay(value)}, not today
        </span>
      )}
    </label>
  );
}

export function MarkCollectedButton({
  bookingId,
  remainingAmount,
  formattedRemaining,
}: {
  bookingId: string;
  remainingAmount: number;
  formattedRemaining: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("picker");
  const [cashStr, setCashStr] = useState("");
  const [upiStr, setUpiStr] = useState("");
  const [discountStr, setDiscountStr] = useState("");
  const [receivedAt, setReceivedAt] = useState(today());
  const [dateOpen, setDateOpen] = useState(false);

  const backdated = receivedAt !== today();

  function openPicker() {
    if (isPending) return;
    setError(null);
    setMode("picker");
    setCashStr("");
    setUpiStr("");
    setDiscountStr("");
    setReceivedAt(today());
    setDateOpen(false);
    setOpen(true);
  }

  function submit(
    cashAmount: number,
    upiAmount: number,
    discountAmount: number = 0,
  ) {
    setError(null);
    startTransition(async () => {
      const result = await markRemainderCollected(bookingId, {
        cashAmount,
        upiAmount,
        discountAmount,
        receivedAt,
      });
      if (result.success) {
        router.refresh();
      } else {
        setError(result.error || "Failed to record collection");
      }
    });
  }

  if (remainingAmount <= 0) return null;

  if (!open) {
    return (
      <div className="mt-2 space-y-2">
        <button
          onClick={openPicker}
          disabled={isPending}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/30 disabled:opacity-60"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          Mark {formattedRemaining} collected at venue
        </button>
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    );
  }

  if (mode === "picker") {
    return (
      <div className="mt-2 space-y-2">
        <p className="text-[11px] font-medium text-amber-200">
          Collected {formattedRemaining} via:
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => submit(remainingAmount, 0)}
            disabled={isPending}
            className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-60"
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Banknote className="h-3.5 w-3.5" />
            )}
            Cash
          </button>
          <button
            onClick={() => submit(0, remainingAmount)}
            disabled={isPending}
            className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-60"
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <QrCode className="h-3.5 w-3.5" />
            )}
            UPI QR
          </button>
        </div>
        <button
          onClick={() => {
            setError(null);
            setMode("split");
          }}
          disabled={isPending}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-60"
        >
          <SplitSquareHorizontal className="h-3.5 w-3.5" />
          Collect part, or split cash + UPI
        </button>
        <ReceivedOnRow
          value={receivedAt}
          onChange={setReceivedAt}
          expanded={dateOpen}
          onExpand={() => setDateOpen(true)}
          disabled={isPending}
        />
        {!isPending && (
          <button
            onClick={() => setOpen(false)}
            className="block w-full text-center text-[11px] text-zinc-500 hover:text-zinc-300"
          >
            Cancel
          </button>
        )}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    );
  }

  // Split entry mode — three legs (Cash, UPI QR, Discount). The
  // discount slice is optional; when omitted the previous two-input
  // behaviour is preserved exactly. Cash + UPI must still be > 0
  // because a 100%-discount collection is a refund-shaped operation
  // and the action rejects it.
  const cash = parseInt(cashStr, 10);
  const upi = parseInt(upiStr, 10);
  const discount = parseInt(discountStr, 10);
  const cashValid = !isNaN(cash) && cash >= 0;
  const upiValid = !isNaN(upi) && upi >= 0;
  const discountValid =
    discountStr === "" || (!isNaN(discount) && discount >= 0);
  const cashN = cashValid ? cash : 0;
  const upiN = upiValid ? upi : 0;
  const discountN = discountStr === "" || isNaN(discount) ? 0 : discount;
  const sum = cashN + upiN + discountN;
  // A part payment is legitimate: the customer pays some now and owes
  // the rest. Only an OVERpayment is rejected.
  const canSubmit =
    cashValid &&
    upiValid &&
    discountValid &&
    sum > 0 &&
    sum <= remainingAmount &&
    cashN + upiN > 0;
  const stillDue = Math.max(0, remainingAmount - sum);

  return (
    <div className="mt-2 space-y-2">
      <p className="text-[11px] font-medium text-amber-200">
        Split {formattedRemaining}:
        <span className="ml-1 font-normal text-zinc-500">
          part payments are fine — the balance stays due
        </span>
      </p>
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1">
          <span className="block text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Cash ₹
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            value={cashStr}
            onChange={(e) => setCashStr(e.target.value)}
            disabled={isPending}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs font-semibold text-white placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            placeholder="0"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            UPI QR ₹
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            value={upiStr}
            onChange={(e) => setUpiStr(e.target.value)}
            disabled={isPending}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs font-semibold text-white placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            placeholder="0"
          />
        </label>
        <label className="space-y-1">
          <span className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            <Tag className="h-2.5 w-2.5" />
            Discount ₹
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            value={discountStr}
            onChange={(e) => setDiscountStr(e.target.value)}
            disabled={isPending}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs font-semibold text-white placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            placeholder="0"
          />
        </label>
      </div>
      <ReceivedOnRow
        value={receivedAt}
        onChange={setReceivedAt}
        expanded={dateOpen}
        onExpand={() => setDateOpen(true)}
        disabled={isPending}
      />
      <p
        className={`text-[11px] ${
          sum === remainingAmount
            ? "text-emerald-400"
            : sum > remainingAmount
            ? "text-red-400"
            : "text-amber-300"
        }`}
      >
        Sum: ₹{sum.toLocaleString("en-IN")} / ₹{remainingAmount.toLocaleString("en-IN")}
        {discountN > 0 ? (
          <span className="ml-2 text-zinc-500">
            (collected ₹{(cashN + upiN).toLocaleString("en-IN")})
          </span>
        ) : null}
        {sum > remainingAmount ? (
          <span className="ml-2">— more than is owed</span>
        ) : stillDue > 0 && sum > 0 ? (
          <span className="ml-2">
            — ₹{stillDue.toLocaleString("en-IN")} stays due at venue
          </span>
        ) : null}
      </p>
      <button
        onClick={() => submit(cashN, upiN, discountN)}
        disabled={!canSubmit || isPending}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/30 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5" />
        )}
        Confirm split collection
        {backdated ? ` on ${prettyDay(receivedAt)}` : ""}
      </button>
      <div className="flex items-center justify-between">
        <button
          onClick={() => {
            setError(null);
            setMode("picker");
          }}
          disabled={isPending}
          className="text-[11px] text-zinc-500 hover:text-zinc-300 disabled:opacity-60"
        >
          ← Back
        </button>
        {!isPending && (
          <button
            onClick={() => setOpen(false)}
            className="text-[11px] text-zinc-500 hover:text-zinc-300"
          >
            Cancel
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
