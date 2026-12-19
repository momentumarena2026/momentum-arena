/**
 * How a confirmed register page becomes orders.
 *
 * A page of the paper book is a day's sales, and there are two honest
 * ways to file it. Neither is right for everyone, so it is a choice
 * rather than a default somebody has to live with:
 *
 *   PER ROW — one order per line, which is what the book literally
 *   records: seventeen sales, seventeen orders. Keeps each sale
 *   separate in the cafe-orders list and in any per-order reporting.
 *
 *   COMBINED — one order for the whole page, which is how this venue's
 *   cafe orders have actually been kept: a single consolidated entry
 *   per day rather than a row per sale. Matches the existing history,
 *   and leaves the list readable when a busy page carries forty lines.
 *
 * The money is identical either way. Every order is priced from the
 * menu, so merging or splitting lines moves no rupees — it only
 * changes how many rows the day is written on.
 */
export type PlanRow = {
  index: number;
  cafeItemId: string;
  qty: number;
  /**
   * "UNPAID" is a real outcome, not a missing value: both tick boxes
   * on the page are empty, so the sale happened and nobody has paid
   * for it. It groups separately from Cash and Online for the same
   * reason they group separately from each other — it is a different
   * statement about where the money is.
   */
  payment: "CASH" | "UPI_QR" | "UNPAID";
};

export type PlannedOrder<T extends PlanRow> = {
  payment: "CASH" | "UPI_QR" | "UNPAID";
  items: { cafeItemId: string; quantity: number }[];
  /** The rows this order was built from, for learning and reporting. */
  rows: T[];
};

/**
 * COMBINED STILL SPLITS BY PAYMENT METHOD, and that is not a
 * compromise — an order carries one payment method, so a page where
 * some sales were cash and some were online cannot honestly become a
 * single order. Forcing it would have to either drop a method or
 * relabel sales that were paid the other way, and both of those lie
 * about how the money arrived. A page paid entirely one way gives
 * exactly one order, which is the common case; a mixed page gives two,
 * and the screen says so before anything is created.
 */
export function planRegisterOrders<T extends PlanRow>(
  rows: T[],
  grouping: "per-row" | "combined",
): PlannedOrder<T>[] {
  if (grouping === "per-row") {
    return rows.map((r) => ({
      payment: r.payment,
      items: [{ cafeItemId: r.cafeItemId, quantity: r.qty }],
      rows: [r],
    }));
  }

  // Insertion-ordered, so the orders come out in the order the page
  // was written rather than in whatever order a hash happens to give.
  const groups = new Map<"CASH" | "UPI_QR" | "UNPAID", PlannedOrder<T>>();
  for (const r of rows) {
    let g = groups.get(r.payment);
    if (!g) {
      g = { payment: r.payment, items: [], rows: [] };
      groups.set(r.payment, g);
    }
    g.rows.push(r);
    // Merge repeats into one line. Eighteen separate water bottles on
    // one page is how the book reads, but an order holding "Water
    // Bottle x1" eighteen times is not a useful record of it, and the
    // quantity column exists precisely to say x18.
    const line = g.items.find((i) => i.cafeItemId === r.cafeItemId);
    if (line) line.quantity += r.qty;
    else g.items.push({ cafeItemId: r.cafeItemId, quantity: r.qty });
  }
  return [...groups.values()];
}

/** What the button should say, before anything is created. */
export function describePlan(count: number, grouping: "per-row" | "combined"): string {
  if (count === 0) return "Nothing to create";
  const plural = `${count} order${count === 1 ? "" : "s"}`;
  if (grouping === "per-row") return `Create ${plural}`;
  // Name the reason the count is not one. A page that silently
  // produced two orders when the admin asked for one would look like
  // the setting had been ignored.
  return count === 1
    ? "Create 1 order for the page"
    : `Create ${plural} — one per payment method`;
}
