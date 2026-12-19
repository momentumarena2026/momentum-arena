import Link from "next/link";
import { listRegisterUploads } from "@/actions/admin-cafe-register";
import { FileText, AlertTriangle, ArrowLeft } from "lucide-react";

export const dynamic = "force-dynamic";

/**
 * /admin/cafe-register/history — what each photographed page produced.
 *
 * The upload row has always recorded which orders it created and
 * nothing ever showed them, so "what did that page make?" could only
 * be answered by scrolling the cafe-orders list and guessing by
 * timestamp. That is the question anyone asks right after confirming a
 * page, and the urgent one after confirming the wrong page.
 *
 * Pages that were read and never confirmed are listed too, and are the
 * ones worth looking at: a page abandoned at review is usually a page
 * the reader got badly wrong.
 */
function istTime(d: Date) {
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default async function RegisterHistoryPage() {
  const uploads = await listRegisterUploads();
  const withOrders = uploads.filter((u) => u.orders.length > 0);
  const totalOrders = uploads.reduce((n, u) => n + u.orders.length, 0);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/cafe-register"
          className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ArrowLeft className="h-4 w-4" />
          Register → Orders
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-white">Pages you have filed</h1>
        <p className="mt-1 max-w-3xl text-zinc-400">
          Every register page that has been read, and the orders each one
          created. {uploads.length} page{uploads.length === 1 ? "" : "s"} read,{" "}
          {withOrders.length} confirmed, {totalOrders} order
          {totalOrders === 1 ? "" : "s"} made.
        </p>
      </div>

      {uploads.length === 0 ? (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-8 text-center text-sm text-zinc-500">
          No pages read yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {uploads.map((u) => (
            <li
              key={u.id}
              className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-white">
                  <FileText className="h-4 w-4 text-zinc-500" />
                  {istTime(u.createdAt)}
                  {u.uploadedBy ? (
                    <span className="font-normal text-zinc-500">· {u.uploadedBy}</span>
                  ) : null}
                </span>
                <span className="text-xs text-zinc-500">
                  {u.rowCount} row{u.rowCount === 1 ? "" : "s"} read ·{" "}
                  {u.autoMatchedCount} matched on their own
                  {u.correctedCount > 0 ? ` · ${u.correctedCount} corrected` : ""}
                </span>
              </div>

              {u.error ? (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  {u.error}
                </p>
              ) : null}

              {u.orders.length === 0 ? (
                <p className="mt-3 text-xs text-zinc-500">
                  Read but never confirmed — no orders were created from this
                  page.
                </p>
              ) : (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {u.orders.map((o) => (
                    <li key={o.id}>
                      <Link
                        href={`/admin/cafe-orders/${o.id}`}
                        className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10"
                      >
                        <span className="font-medium text-zinc-200">
                          {o.orderNumber}
                        </span>
                        <span className="text-zinc-500">
                          {o.itemCount} item{o.itemCount === 1 ? "" : "s"}
                        </span>
                        <span className="font-semibold text-emerald-300">
                          ₹{o.totalAmount.toLocaleString("en-IN")}
                        </span>
                        {o.method ? (
                          <span className="text-zinc-500">{o.method}</span>
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              {u.missingOrders > 0 ? (
                <p className="mt-2 text-xs text-amber-300">
                  {u.missingOrders} order{u.missingOrders === 1 ? "" : "s"} from
                  this page {u.missingOrders === 1 ? "has" : "have"} since been
                  deleted.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
