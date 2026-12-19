import {
  getCafeMenuOptions,
  listCellSamples,
} from "@/actions/admin-cafe-register";
import { countBundledSamples } from "@/lib/cafe-register/pipeline";
import Link from "next/link";
import { CafeRegisterClient } from "./register-client";

export const dynamic = "force-dynamic";

/**
 * /admin/cafe-register — the paper book, typed for you.
 *
 * The cafe records every counter sale by hand in a daily register.
 * Re-keying that into the system is the tedious part, and tedium is where
 * takings go missing. This reads the page and hands back a table to check.
 *
 * It reads; it does not decide. Every row is editable, every row says how
 * it was arrived at, and no order exists until a human presses the button —
 * because these lines are real money against real tills, and the value
 * here is saving the typing, not skipping the checking.
 *
 * The reader is entirely in-house: no model, no API, nothing leaves the
 * server. See lib/cafe-register/candidates.ts for why the price column
 * rather than the handwriting is what identifies an item on this menu,
 * and lib/cafe-register/signature.ts for how it learns.
 */
export default async function AdminCafeRegisterPage() {
  const [menu, samples] = await Promise.all([
    getCafeMenuOptions(),
    listCellSamples("ITEM"),
  ]);
  // Counted against the live menu, not taken as a constant: an item
  // renamed or repriced drops its head start, and the panel should say
  // so rather than keep quoting the number in the file.
  const builtIn = countBundledSamples(menu);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-bold text-white">Register → Orders</h1>
          {/* Where you look right after confirming a page — and the
              first place you look after confirming the wrong one. */}
          <Link
            href="/admin/cafe-register/history"
            className="text-sm text-zinc-400 underline-offset-4 hover:text-zinc-200 hover:underline"
          >
            Pages you have filed →
          </Link>
        </div>
        <p className="mt-1 max-w-3xl text-zinc-400">
          Photograph a page of the daily cafe register and it comes back as a
          table you can check and correct. Type the price and the item list
          narrows to what costs that much; whatever you confirm becomes an
          example the next page is read against.
        </p>
      </div>

      <CafeRegisterClient menu={menu} samples={samples} builtIn={builtIn} />
    </div>
  );
}
