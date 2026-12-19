"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Upload, Loader2, Check, X, Trash2, AlertTriangle } from "lucide-react";
import {
  extractRegisterImage,
  confirmRegisterOrders,
  deleteCellSample,
  type SampleRow,
} from "@/actions/admin-cafe-register";
// Types come from the reader, not from the action: a `"use server"`
// module cannot re-export a type (gotcha 37).
import type { ExtractResult, ReviewRow } from "@/lib/cafe-register/pipeline";
import { candidatesForLine } from "@/lib/cafe-register/candidates";
import { describePlan, planRegisterOrders } from "@/lib/cafe-register/order-plan";
import { getTodayIST } from "@/lib/ist-date";

type MenuOption = { id: string; name: string; price: number; popularity?: number };

/**
 * Photograph the register page, check what was read, create the orders.
 *
 * The review table is the feature. The reader saves the typing; the
 * checking is not optional, because these rows become real orders
 * against real tills and a misread digit is money.
 *
 * ── Why the page shows pictures, not transcriptions ──────────────────
 *
 * The reader does not transcribe the item column at all — it matches
 * the cell's SHAPE against cells the admin has already labelled (see
 * lib/cafe-register/signature.ts). So there is no text to display, and
 * showing one would be a lie anyway. The cropped handwriting goes
 * beside the dropdown instead, which is strictly better for checking:
 * the admin reads the actual pen strokes rather than someone's guess at
 * them.
 *
 * ── Why the price field is editable and leads ────────────────────────
 *
 * Four items on this menu share a name at different prices — Sprite and
 * Thums Up at ₹20, ₹50 and ₹85 — so the price is the only column that
 * can say which was sold. Typing it narrows the item dropdown to the
 * one to seven items that cost that much, and teaches the price reader
 * at the same time. It is the fastest field on the row and it does the
 * most work.
 */
export function CafeRegisterClient({
  menu,
  samples,
  builtIn,
}: {
  menu: MenuOption[];
  samples: SampleRow[];
  /** Samples shipped with the deploy, built from real register pages
   *  in the repo. Not listed below: they carry no crop to eyeball. */
  builtIn: number;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExtractResult | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  // Which rows the admin changed. Kept apart from the rows themselves
  // because it is about the EDIT, not the value.
  const [corrected, setCorrected] = useState<Set<number>>(new Set());
  // Rows where the admin asked to see the whole menu rather than the
  // price's candidates — for a genuine off-menu or mispriced line.
  const [showAll, setShowAll] = useState<Set<number>>(new Set());
  // One date for the whole page. A page of the paper register IS a day,
  // and that is almost never the day someone photographs it.
  const todayKey = getTodayIST();
  const [grouping, setGrouping] = useState<"per-row" | "combined">("per-row");
  const [pageDate, setPageDate] = useState(todayKey);
  const [done, setDone] = useState<string | null>(null);

  const byId = useMemo(() => new Map(menu.map((m) => [m.id, m])), [menu]);

  async function onPick(file: File) {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      // Read locally to a data URL. The page stays in the cafe; nothing
      // needs a public copy of the day's takings to exist, and now that
      // no third party reads it, nothing ever leaves this server.
      const dataUrl = await shrinkToDataUrl(file);
      const res = await extractRegisterImage(dataUrl);
      setResult(res);
      setRows(res.rows);
      setCorrected(new Set());
      setShowAll(new Set());
      if (res.error) setError(res.error);
      else if (res.rows.length === 0) {
        setError("Nothing readable on that page. Try a straighter, brighter photo.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that image.");
    } finally {
      setBusy(false);
    }
  }

  function setRow(i: number, patch: Partial<ReviewRow>, isCorrection = false) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    if (isCorrection) setCorrected((c) => new Set(c).add(i));
  }

  /**
   * Re-narrow a row after the admin edits its price or quantity.
   *
   * Runs the same pure rule the server ran, so the dropdown and the
   * server agree about what a price allows. If the item already chosen
   * is not among the new candidates it is CLEARED rather than kept —
   * silently leaving a ₹20 item on a row the admin just marked ₹85
   * would create an order at the wrong money, which is the one outcome
   * this whole screen exists to prevent.
   */
  function repriceRow(i: number, price: number | null, qty: number) {
    setRows((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r;
        const c = candidatesForLine(menu, price, qty);
        const stillValid = r.cafeItemId && c.ids.has(r.cafeItemId);
        const only = c.items.length === 1 ? c.items[0].id : null;
        const nextId = stillValid ? r.cafeItemId : only;
        return {
          ...r,
          writtenPrice: price,
          qty,
          priceReading: c.reading,
          candidates: c.items,
          cafeItemId: nextId,
          itemName: nextId ? (byId.get(nextId)?.name ?? null) : null,
          source: nextId ? (only ? "price-only" : r.source) : "none",
        };
      }),
    );
    setCorrected((c) => new Set(c).add(i));
  }

  const ready = rows.filter((r) => r.cafeItemId && r.payment);
  const blocked = rows.length - ready.length;
  // Unpaid rows are created like any other — the sale happened and the
  // stock moved. What is different is that the whole total becomes a
  // balance to chase, so the count is called out before anything is
  // created rather than discovered in the orders list afterwards.
  const unpaid = ready.filter((r) => r.payment === "UNPAID");
  // A due with neither slot nor sport cannot be placed against a
  // booking at all, which is the state worth warning about.
  const unpaidNoSlot = unpaid.filter((r) => !r.writtenTime || !r.sport).length;

  function create() {
    setError(null);
    startTransition(async () => {
      const res = await confirmRegisterOrders({
        uploadId: result?.uploadId ?? null,
        orderDate: pageDate !== todayKey ? pageDate : undefined,
        rows: rows
          .map((r, i) => ({ r, i }))
          .filter(({ r }) => r.cafeItemId && r.payment)
          .map(({ r, i }) => ({
            index: r.index,
            cafeItemId: r.cafeItemId as string,
            qty: r.qty,
            payment: r.payment as "CASH" | "UPI_QR" | "UNPAID",
            writtenTime: r.writtenTime ?? null,
            sport: r.sport ?? null,
            writtenPrice: r.writtenPrice,
            corrected: corrected.has(i),
          })),
        grouping,
      });
      if (!res.success) {
        setError(res.error ?? "Couldn't create the orders.");
        return;
      }
      setDone(
        `Created ${res.created} order${res.created === 1 ? "" : "s"}` +
          (res.failed ? `, ${res.failed} failed` : "") +
          `. Learned ${res.learned} cell${res.learned === 1 ? "" : "s"} of handwriting.`,
      );
      setRows([]);
      setResult(null);
      setPageDate(todayKey);
      router.refresh();
    });
  }

  // How the page gets filed. Per-row is the default because it is what
  // the book literally records and what this screen did before the
  // choice existed; combined matches how this venue's cafe orders have
  // actually been kept, one consolidated entry per day.
  const planned = planRegisterOrders(
    ready.map((r) => ({
      index: r.index,
      cafeItemId: r.cafeItemId as string,
      qty: r.qty,
      payment: r.payment as "CASH" | "UPI_QR" | "UNPAID",
    })),
    grouping,
  );

  const taught = result?.taught;
  const coldStart = taught != null && taught.prices === 0;

  return (
    <div className="space-y-6">
      {/* ── Upload ───────────────────────────────────────────────── */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onPick(f);
            e.target.value = "";
          }}
        />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {busy ? "Reading the page…" : "Photograph or upload a page"}
        </button>
        <p className="mt-2 text-xs text-zinc-500">
          A straight, well-lit photo of one page, with the ruled lines visible.
          The page is read here on the server — nothing is sent anywhere else.
          Every row comes back editable; nothing is created until you press the
          button at the bottom.
        </p>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}
      {done ? (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {done}
        </div>
      ) : null}

      {/* ── The grid it found ────────────────────────────────────── */}
      {result?.pagePng ? (
        <GridOverlay png={result.pagePng} overlay={result.overlay} />
      ) : null}

      {/* ── Review ───────────────────────────────────────────────── */}
      {rows.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-white">
              {rows.length} row{rows.length === 1 ? "" : "s"} read
            </h2>
            <p className="text-xs text-zinc-500">
              {result?.autoMatched ?? 0} filled in automatically
              {blocked > 0 ? ` · ${blocked} need an item or a payment method` : ""}
              {/* Said out loud rather than done quietly: a row that
                  vanishes without explanation is indistinguishable
                  from a row the reader missed. */}
              {result?.headingSkipped ? " · column-heading row ignored" : ""}
            </p>
          </div>

          {/* The cold start, said plainly. Without this the first page
              looks like a broken feature rather than an empty one. */}
          {coldStart ? (
            <p className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-xs leading-relaxed text-sky-200/90">
              Nothing has been taught yet, so the prices and items are blank on
              this first page — type them in and they become the examples the
              next page is read against. Expect two or three pages of typing
              before rows start filling themselves in.
            </p>
          ) : null}

          <div className="overflow-x-auto rounded-xl border border-zinc-800">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="bg-zinc-900/60 text-left text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">On the page</th>
                  <th className="px-3 py-2 font-medium">Price written</th>
                  <th className="px-3 py-2 font-medium">Qty</th>
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 font-medium">Charged</th>
                  <th className="px-3 py-2 font-medium">Paid by</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {rows.map((r, i) => {
                  const item = r.cafeItemId ? byId.get(r.cafeItemId) : null;
                  const all = showAll.has(i);
                  const options = all || r.candidates.length === 0 ? menu : r.candidates;
                  return (
                    <tr key={r.index} className={r.cafeItemId ? "" : "bg-amber-500/5"}>
                      {/* The handwriting itself. No transcription to
                          disagree with — the admin checks the strokes. */}
                      <td className="px-3 py-2">
                        {r.itemCrop ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={r.itemCrop}
                            alt="the item as written on the page"
                            className="h-8 max-w-[180px] rounded border border-zinc-800 bg-white object-contain"
                          />
                        ) : (
                          <span className="text-xs text-zinc-600">blank</span>
                        )}
                        <div className="mt-0.5">
                          <SourceTag source={r.source} confidence={r.confidence} />
                        </div>
                      </td>

                      {/* Leads the row, because it decides the row. */}
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-zinc-600">₹</span>
                          <input
                            type="number"
                            min={0}
                            step="1"
                            value={r.writtenPrice ?? ""}
                            placeholder="?"
                            onChange={(e) => {
                              const v = e.target.value.trim();
                              repriceRow(i, v === "" ? null : Number(v), r.qty);
                            }}
                            className={`w-20 rounded border bg-zinc-950 px-2 py-1.5 text-sm text-white ${
                              r.writtenPrice == null
                                ? "border-amber-500/60"
                                : "border-zinc-700"
                            }`}
                          />
                        </div>
                        {r.writtenPrice != null && r.priceReading === "line-total" && r.qty > 1 ? (
                          <span className="mt-0.5 block text-[10px] text-zinc-500">
                            read as the line total · ₹{Math.round((r.writtenPrice / r.qty) * 100) / 100} each
                          </span>
                        ) : null}
                      </td>

                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={1}
                          value={r.qty}
                          onChange={(e) =>
                            repriceRow(i, r.writtenPrice, Math.max(1, Number(e.target.value) || 1))
                          }
                          className="w-16 rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-white"
                        />
                      </td>

                      <td className="px-3 py-2">
                        <select
                          value={r.cafeItemId ?? ""}
                          onChange={(e) =>
                            setRow(
                              i,
                              {
                                cafeItemId: e.target.value || null,
                                itemName: byId.get(e.target.value)?.name ?? null,
                              },
                              true,
                            )
                          }
                          className={`w-full rounded border bg-zinc-950 px-2 py-1.5 text-sm text-white ${
                            r.cafeItemId ? "border-zinc-700" : "border-amber-500/60"
                          }`}
                        >
                          <option value="">
                            {r.writtenPrice == null
                              ? "— type the price first —"
                              : "— pick an item —"}
                          </option>
                          {options.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} · ₹{m.price}
                            </option>
                          ))}
                        </select>
                        {/* How much the price actually narrowed things.
                            One candidate means the row is settled. */}
                        <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                          {r.candidates.length > 0 && !all ? (
                            <span className="text-zinc-500">
                              {r.candidates.length === 1
                                ? "only item at this price"
                                : `${r.candidates.length} items at this price`}
                            </span>
                          ) : null}
                          {!all && r.candidates.length > 0 ? (
                            <button
                              onClick={() => setShowAll((s) => new Set(s).add(i))}
                              className="text-zinc-600 underline hover:text-zinc-400"
                            >
                              show whole menu
                            </button>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 py-2 text-xs">
                        {item ? (
                          <span className="text-zinc-300">₹{item.price * r.qty}</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                        {/* The written figure is never merged into the
                            charge. A price change, a staff discount and
                            a misread digit look identical here and need
                            different answers — so both numbers show. */}
                        {r.priceWarning ? (
                          <span
                            className="ml-2 inline-flex items-center gap-1 text-amber-300"
                            title={`The page says ₹${r.priceWarning.written}; the menu says ₹${r.priceWarning.expected}`}
                          >
                            <AlertTriangle size={11} />₹{r.priceWarning.written} on page
                          </span>
                        ) : null}
                      </td>

                      <td className="px-3 py-2 align-top">
                        <select
                          value={r.payment ?? ""}
                          onChange={(e) =>
                            setRow(i, {
                              payment: (e.target.value || null) as ReviewRow["payment"],
                            })
                          }
                          className={`rounded border bg-zinc-950 px-2 py-1.5 text-sm ${
                            r.payment === "UNPAID"
                              ? "border-amber-500/60 text-amber-200"
                              : r.payment
                                ? "border-zinc-700 text-white"
                                : "border-amber-500/60 text-white"
                          }`}
                        >
                          <option value="">— pick —</option>
                          <option value="CASH">Cash</option>
                          <option value="UPI_QR">Online</option>
                          {/* Read straight off the page: both boxes
                              empty means nobody has paid. Not a
                              fallback for an unreadable tick — that
                              stays "— pick —". */}
                          <option value="UNPAID">Not paid</option>
                        </select>

                        {/* The slot is asked for ONLY where money is
                            owed. The register names a customer by when
                            they were playing rather than by name, so on
                            an unpaid row it is the only handle on who
                            owes; on a paid row nobody needs it, and
                            asking would be noise on every line. */}
                        {r.payment === "UNPAID" ? (
                          <div className="mt-1.5 space-y-1">
                            {r.timeCrop ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={r.timeCrop}
                                alt="the time written on this row"
                                className="h-7 rounded border border-zinc-700 bg-white object-contain"
                              />
                            ) : null}
                            <input
                              value={r.writtenTime ?? ""}
                              onChange={(e) => setRow(i, { writtenTime: e.target.value })}
                              placeholder="slot, e.g. 7–8 pm"
                              className={`w-28 rounded border bg-zinc-950 px-2 py-1 text-xs text-white ${
                                r.writtenTime ? "border-zinc-700" : "border-amber-500/60"
                              }`}
                            />
                            {/* The (P)/(C)/(CP)/(F) tag at the end of
                                the item cell. A slot alone names
                                nobody — the cricket ground, the
                                football turf and the pickleball court
                                can all be booked for the same hour —
                                so this is the other half of the
                                address. It is read off the item crop
                                shown on this row: the reader matches
                                cell shapes and never reads text, so
                                it cannot pull the letters out itself. */}
                            <select
                              value={r.sport ?? ""}
                              onChange={(e) => setRow(i, { sport: e.target.value || null })}
                              className={`w-28 rounded border bg-zinc-950 px-2 py-1 text-xs text-white ${
                                r.sport ? "border-zinc-700" : "border-amber-500/60"
                              }`}
                            >
                              <option value="">— sport —</option>
                              <option value="Pickleball">(P) Pickleball</option>
                              <option value="Cricket">(C) Cricket</option>
                              <option value="Football">(F) Football</option>
                              <option value="Cricket + Pickleball">(CP) Cricket + Pickleball</option>
                              <option value="Cricket + Football">(CF) Cricket + Football</option>
                            </select>
                            {!r.writtenTime || !r.sport ? (
                              <span className="flex items-center gap-1 text-[10px] leading-tight text-amber-300">
                                <AlertTriangle size={10} className="shrink-0" />
                                {!r.writtenTime && r.timeHasInk
                                  ? "Couldn't read the slot — read it off the page so the due can be chased."
                                  : !r.writtenTime
                                    ? "No slot written on this row."
                                    : "Pick the sport from the tag on the item cell."}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </td>

                      <td className="px-3 py-2 text-right">
                        <button
                          onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                          title="Drop this row"
                          className="text-zinc-600 hover:text-red-400"
                        >
                          <X size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Which day this page is. Sits directly above the create
              button because it applies to every row below it, and
              because getting it wrong files a day's takings on the
              wrong day. */}
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
            <div>
              <label
                htmlFor="register-page-date"
                className="block text-xs font-medium text-zinc-400"
              >
                Date on this register page
              </label>
              <input
                id="register-page-date"
                type="date"
                value={pageDate}
                onChange={(e) => setPageDate(e.target.value || todayKey)}
                className="mt-1 rounded-lg border border-zinc-700 bg-zinc-800 p-2 text-sm text-white"
              />
            </div>
            <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-zinc-500">
              {pageDate === todayKey ? (
                <>
                  All {ready.length} order{ready.length === 1 ? "" : "s"} will be
                  filed under today. Change this if you are entering an older
                  page.
                </>
              ) : (
                <span className="text-amber-200/90">
                  All {ready.length} order{ready.length === 1 ? "" : "s"} will be
                  filed under {prettyDate(pageDate)}, and count toward that
                  day&apos;s takings — not today&apos;s.
                </span>
              )}
            </p>
          </div>

          {/* ── How to file the page ───────────────────────────── */}
          <div className="space-y-2">
            <span className="block text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              File this page as
            </span>
            <div className="flex flex-wrap gap-2">
              {([
                {
                  key: "per-row" as const,
                  title: "Separate orders",
                  blurb: `One per line — ${ready.length} order${ready.length === 1 ? "" : "s"}`,
                },
                {
                  key: "combined" as const,
                  title: "One order",
                  blurb:
                    planned.length > 1
                      ? `The whole page — ${planned.length}, one per payment method`
                      : "The whole page as a single order",
                },
              ]).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setGrouping(opt.key)}
                  disabled={pending}
                  aria-pressed={grouping === opt.key}
                  className={`flex-1 min-w-[200px] rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                    grouping === opt.key
                      ? "border-emerald-500/50 bg-emerald-500/10"
                      : "border-zinc-700 bg-zinc-900/60 hover:border-zinc-600"
                  }`}
                >
                  <span
                    className={`block text-sm font-semibold ${
                      grouping === opt.key ? "text-emerald-200" : "text-zinc-300"
                    }`}
                  >
                    {opt.title}
                  </span>
                  <span className="block text-[11px] text-zinc-500">{opt.blurb}</span>
                </button>
              ))}
            </div>
            {grouping === "combined" ? (
              <p className="text-[11px] leading-relaxed text-zinc-500">
                Repeats are merged into a quantity, so eighteen water bottles
                become one line of ×18. The money is the same either way — every
                order is priced from the menu.
                {planned.length > 1
                  ? " This page mixes Cash and Online, and an order carries one payment method, so it cannot honestly be a single order."
                  : ""}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={create}
              disabled={pending || ready.length === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {describePlan(planned.length, grouping)}
            </button>
            {blocked > 0 ? (
              <span className="text-xs text-amber-300">
                {blocked} row{blocked === 1 ? "" : "s"} still need an item or a payment
                method — they won&apos;t be created.
              </span>
            ) : null}
            {unpaid.length > 0 ? (
              <span className="text-xs text-amber-300">
                {unpaid.length} row{unpaid.length === 1 ? "" : "s"} had neither box
                ticked — filed as money owed, not as a sale that was paid for.
                {unpaidNoSlot > 0
                  ? ` ${unpaidNoSlot} of them ${unpaidNoSlot === 1 ? "is" : "are"} missing a slot or a sport, so there is nothing to say whose due it is.`
                  : ""}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ── What it has learned ──────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-white">
          Handwriting it knows{" "}
          <span className="text-zinc-500">({samples.length + builtIn})</span>
        </h2>
        <p className="max-w-3xl text-sm text-zinc-400">
          Every row you approve stores that cell against the item you chose, and
          the next page is read by comparing against these. Nothing was
          configured by hand — this is what the register has actually been
          written as. Remove one that is wrong and the reader stops learning
          from the mistake.
        </p>
        {builtIn > 0 ? (
          <p className="max-w-3xl text-sm text-zinc-500">
            {builtIn} of these came built in, read off four pages of this
            register kept with the code, so the first upload is not starting
            from nothing. They are not shown below — there is no crop to
            check them against, and a list you cannot audit does not belong
            in one whose point is that you can. Your own approvals are added
            on top and are preferred where they overlap.
          </p>
        ) : null}
        {samples.length === 0 ? (
          <p className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-6 text-sm text-zinc-500">
            {builtIn > 0
              ? "Nothing approved here yet — the built-in pages above are doing the reading. Approve a page and your own handwriting starts appearing here."
              : "Nothing learned yet. Upload a page and approve it."}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {samples.map((s) => (
              <li
                key={s.id}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm"
              >
                {s.crop ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={s.crop}
                    alt=""
                    className="h-7 max-w-[140px] rounded border border-zinc-800 bg-white object-contain"
                  />
                ) : null}
                <span className="text-zinc-600">→</span>
                <span className="text-emerald-300">{s.itemName}</span>
                <button
                  onClick={() =>
                    startTransition(async () => {
                      await deleteCellSample(s.id);
                      router.refresh();
                    })
                  }
                  title="Forget this"
                  className="text-zinc-600 hover:text-red-400"
                >
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * The page with the detected grid drawn over it.
 *
 * This is the real check on a classical segmenter, and the reason the
 * reader returns a grid even when it is poor. Segmentation does not
 * degrade gracefully — a page shot at an angle produces cells that
 * straddle two columns and read a price as an item — and no confidence
 * number catches that honestly. A human seeing the Price rule drawn
 * through the middle of the Item column catches it instantly.
 */
function GridOverlay({
  png,
  overlay,
}: {
  png: string;
  overlay: ExtractResult["overlay"];
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-xs font-medium text-zinc-400 underline hover:text-zinc-200"
      >
        {open ? "Hide" : "Check"} the columns it found
      </button>
      {open ? (
        <>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
            Green lines are the column rules it detected; the labels are what it
            thinks each column holds. If they do not line up with the page,
            re-shoot it straighter — the rows below will be wrong.
          </p>
          <div className="relative mt-2 inline-block max-w-full overflow-hidden rounded-lg border border-zinc-800">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={png} alt="the page as the reader straightened it" className="block max-w-full" />
            {overlay ? (
              <svg
                viewBox={`0 0 ${overlay.width} ${overlay.height}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {overlay.columnRules.map((x, i) => (
                  <line
                    key={`c${i}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={overlay.height}
                    stroke="rgb(16 185 129)"
                    strokeWidth={2}
                    opacity={0.75}
                  />
                ))}
                {overlay.rows.map((r, i) => (
                  <rect
                    key={`r${i}`}
                    x={overlay.columnRules[0]}
                    y={r.y}
                    width={
                      overlay.columnRules[overlay.columnRules.length - 1] -
                      overlay.columnRules[0]
                    }
                    height={r.height}
                    fill="rgb(56 189 248)"
                    opacity={i % 2 === 0 ? 0.1 : 0.05}
                  />
                ))}
              </svg>
            ) : null}
          </div>
          {overlay ? (
            <p className="mt-1 text-[11px] text-zinc-500">
              Columns, left to right: {overlay.roles.join(" · ")}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function SourceTag({
  source,
  confidence,
}: {
  source: ReviewRow["source"];
  confidence: number;
}) {
  const map = {
    "price-only": ["price settles it", "border-emerald-500/40 text-emerald-300"],
    learned: [
      `recognised${confidence ? ` · ${Math.round(confidence * 100)}%` : ""}`,
      "border-sky-500/40 text-sky-300",
    ],
    // Deliberately worded as a prior, not a reading. Nothing read this
    // row's handwriting; the shop's own order history says this item is
    // nearly always the one sold at this price. The admin should glance
    // at the crop beside it, which is why it does not get the confident
    // green of a price that settles the row on its own.
    "usually-sold": ["usually this · check", "border-violet-500/50 text-violet-300"],
    none: ["not recognised", "border-amber-500/60 text-amber-200"],
  } as const;
  const [label, cls] = map[source];
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[10px] ${cls}`}>{label}</span>
  );
}

/**
 * How far to scale a photo before sending it.
 *
 * Bounded by WIDTH, not by the longest side, and that distinction is
 * the whole point. A register page is a page: photographed portrait,
 * taller than it is wide. Capping the longest side caps the HEIGHT,
 * and the width — the only dimension the reader measures anything in —
 * is left to fall wherever the aspect ratio puts it.
 *
 * The old cap of 1800 on the longest side handed a 3024x4032 phone
 * photo to the server at 1350px wide. The reader works at 1400. So a
 * perfect camera-roll original arrived BELOW the working width and
 * was upscaled on arrival, while the admin was being told to send a
 * better photograph. There was no better photograph to send; the
 * browser was throttling it on the way out.
 *
 * Capped generously rather than exactly at 1400: the thresholding
 * pass whose cost grows with the square of the width runs on the
 * server's own 1400px copy, so extra pixels here cost upload bytes
 * and a decode, not the expensive pass. Bytes we have — the body
 * limit is 6mb. Detail in a one-pixel pen line we cannot get back.
 */
export function fitForReader(
  width: number,
  height: number,
): { width: number; height: number } {
  const MAX_WIDTH = 2200;
  // A bound on the other side too, so a panorama-tall photograph
  // cannot turn into tens of megabytes on its own.
  const MAX_HEIGHT = 3400;
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Downscale in the browser before sending. See fitForReader. */
async function shrinkToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const { width: w, height: h } = fitForReader(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't process that image.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  // JPEG at 0.9 rather than 0.85: the reader thresholds against a local
  // mean, and JPEG ringing around a pen stroke is exactly the kind of
  // noise that costs it. The extra bytes are cheaper than a misread row.
  return canvas.toDataURL("image/jpeg", 0.9);
}

/** "Tue, 10 Nov 2026" — the chosen day as an admin in Mathura reads it. */
function prettyDate(dateKey: string): string {
  // Midday UTC so the IST rendering can never fall back a day.
  return new Date(`${dateKey}T12:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}
