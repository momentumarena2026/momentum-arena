"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateCafeOrderDate } from "@/actions/admin-cafe-orders";
import { CalendarDays, Loader2 } from "lucide-react";

/**
 * Move a cafe order to a different calendar day.
 *
 * Cafe revenue is cash-basis, so the day an order carries is the day
 * its money is reported on. The POS already asks for a date when the
 * sale is rung up; this is the correction for one entered wrong — a
 * Saturday sale typed in on Monday and left on Monday is a Saturday
 * that under-reports and a Monday that over-reports, in every figure
 * downstream.
 *
 * Collapsed it is a date pill; open it is a date input with Save. The
 * hint says both columns move, because "the invoice still says the old
 * day" would otherwise be a surprise worth a support call.
 */
export function EditCafeOrderDate({
  orderId,
  dateKey,
  hasPaymentDate,
}: {
  orderId: string;
  /** Current order day as YYYY-MM-DD in IST — computed server-side so
   *  the pill and the input never disagree about the timezone. */
  dateKey: string;
  /** Whether a confirmed payment date will move along with it. */
  hasPaymentDate: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(dateKey);
  const [error, setError] = useState<string | null>(null);

  function openEditor() {
    // Re-seed from the prop: another edit may have refreshed the page
    // since this component mounted.
    setDraft(dateKey);
    setError(null);
    setOpen(true);
  }

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await updateCafeOrderDate(orderId, draft);
      if (result.success) {
        setOpen(false);
        router.refresh();
      } else {
        setError(result.error);
      }
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={openEditor}
        className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-500 hover:text-white"
      >
        <CalendarDays className="h-3 w-3" />
        Change order date
      </button>
    );
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-zinc-700 bg-zinc-900 p-3">
      <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        Order date
      </label>
      <input
        type="date"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-white focus:border-emerald-400 focus:outline-none"
      />
      <p className="text-[11px] text-zinc-500">
        The day this sale is reported on
        {hasPaymentDate
          ? " — the payment date moves with it, so the invoice and the takings agree."
          : "."}{" "}
        Any balance collected later keeps the day it actually arrived.
      </p>
      {error && <p className="text-[11px] text-red-400">{error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={isPending || !draft}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {isPending && <Loader2 className="h-3 w-3 animate-spin" />}
          Save date
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
