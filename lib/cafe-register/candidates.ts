/**
 * Narrowing a register line to the items it could possibly be, from the
 * price written beside it.
 *
 * ── Why the price leads ──────────────────────────────────────────────
 *
 * This menu has four names that exist at more than one price:
 *
 *     Sprite        ₹20 · ₹50 · ₹85
 *     Thums Up      ₹20 · ₹50 · ₹85
 *     Fanta         ₹50 · ₹85
 *     Water bottle   ₹5 · ₹20
 *
 * Those are separate rows with the SAME name — the size is in the
 * price, not the text. So "is this a can or a bottle", the question the
 * counter staff actually have to answer, cannot be settled by reading
 * the handwriting however well it is read. Only the price settles it.
 *
 * That inverts the usual design. The item column is not the key with
 * the price as a sanity check; the price is the key, and the item
 * column chooses within what the price allows. Nine of the sixteen
 * prices on this menu identify an item outright.
 *
 * Pure: the menu is passed in. No database, no I/O.
 */

export type MenuItem = {
  id: string;
  name: string;
  price: number;
  /**
   * Units of this item actually sold recently, from the shop's own
   * order history. Zero when it has never sold, undefined when nobody
   * supplied the figure.
   *
   * This is the one piece of knowledge the reader has on a cold page
   * that does not come from the handwriting. Four items share 20 rupees
   * on this menu, but over sixty days Water Bottle sold 251 of them and
   * Limca and Sting sold none at all — so an alphabetical list puts
   * "Coca Cola" first and the right answer fourth, on the single most
   * common row in the register.
   */
  popularity?: number;
};

/** Prices are rupees stored as Float, so equality is a tolerance, not
 *  an `===`. Half a rupee is well inside the gap between any two menu
 *  prices and well outside any rounding error. */
const PRICE_EPSILON = 0.5;

/** How the written figure was read. Shown to the admin, because the two
 *  readings put the row at very different money. */
export type PriceReading = "line-total" | "unit" | "unknown";

export type PriceCandidates = {
  /** Items whose price matches, cheapest-name-first for a stable list. */
  items: MenuItem[];
  /** The per-unit price the match was made on. */
  unitPrice: number | null;
  reading: PriceReading;
  /** Ids, ready to hand to the signature matcher as a filter. */
  ids: Set<string>;
};

/**
 * Which items could a line at this price and quantity be?
 *
 * The register is written both ways round — most lines carry the line
 * total ("W.B, qty 2, 40") but a hurried one carries the unit price —
 * so both readings are tried rather than assuming. When quantity is 1
 * they are the same question and `reading` says "unit".
 *
 * Preference goes to the line-total reading when both work, because
 * that is what the book does on every multi-quantity line observed so
 * far. It is a preference and not a rule, and `reading` carries it to
 * the screen so a wrong guess is visible rather than silent.
 */
export function candidatesForLine(
  menu: MenuItem[],
  writtenPrice: number | null,
  qty: number,
): PriceCandidates {
  const none: PriceCandidates = {
    items: [],
    unitPrice: null,
    reading: "unknown",
    ids: new Set(),
  };
  if (writtenPrice == null || !Number.isFinite(writtenPrice) || writtenPrice <= 0) {
    return none;
  }
  const n = Math.max(1, Math.round(qty));

  if (n === 1) {
    const items = atPrice(menu, writtenPrice);
    return items.length
      ? { items, unitPrice: writtenPrice, reading: "unit", ids: idsOf(items) }
      : none;
  }

  const asLineTotal = atPrice(menu, writtenPrice / n);
  if (asLineTotal.length) {
    return {
      items: asLineTotal,
      unitPrice: writtenPrice / n,
      reading: "line-total",
      ids: idsOf(asLineTotal),
    };
  }

  const asUnit = atPrice(menu, writtenPrice);
  if (asUnit.length) {
    return { items: asUnit, unitPrice: writtenPrice, reading: "unit", ids: idsOf(asUnit) };
  }

  return none;
}

/** Every menu item at a given price. */
export function atPrice(menu: MenuItem[], price: number): MenuItem[] {
  return menu
    .filter((m) => Math.abs(m.price - price) < PRICE_EPSILON)
    // Most-sold first, alphabetical only to break a tie. The admin
    // reads down a list whose first entry is usually the answer.
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0) || a.name.localeCompare(b.name));
}

/**
 * The candidate that history says is almost certainly the one, or null.
 *
 * Not a guess at the handwriting — the reader cannot read it yet. It is
 * the shop's own record: when one item at a price accounts for nearly
 * everything sold at that price, offering it pre-selected saves the
 * admin a choice they would have made anyway, and they can still change
 * it. Deliberately strict, because a wrong default that looks right is
 * worse than no default: it needs a real volume behind it AND an
 * overwhelming share, so a single past sale can never decide a row.
 */
export function dominantChoice(
  items: MenuItem[],
  opts: { minShare?: number; minUnits?: number; minRivals?: number } = {},
): MenuItem | null {
  if (items.length === 0) return null;
  if (items.length === 1) return items[0];
  const total = items.reduce((sum, m) => sum + (m.popularity ?? 0), 0);
  if (total < (opts.minUnits ?? 8)) return null;
  const best = items[0];
  const share = (best.popularity ?? 0) / total;
  if (share < (opts.minShare ?? 0.8)) return null;

  // At least one RIVAL must have sold too, or we refuse.
  //
  // This looks backwards and is the most important line here. A field
  // of rivals all on zero is the WEAKEST evidence, not the strongest:
  // it cannot tell "nobody ever buys it" from "it was added to the
  // menu last month and has not been recorded yet". Measured on the
  // real page, 60 rupees had Curls on 13 units against Natkhat on
  // zero — a 100% share — and the row was a Natkhat. Twenty rupees
  // had Water Bottle on 251 against Thums Up 18, Sprite 7 and Coca
  // Cola 6, an 89% share with live rivals, and was right on all six
  // rows it covered.
  //
  // So the test is not "how far ahead is the leader" but "is this a
  // price the shop has really sold a mix at, and does one item still
  // dominate that mix".
  const rivalsWithHistory = items.slice(1).filter((m) => (m.popularity ?? 0) > 0).length;
  return rivalsWithHistory >= (opts.minRivals ?? 1) ? best : null;
}

/**
 * The distinct prices on the menu, ascending.
 *
 * This is the label set the price column is classified against. The
 * price cell is never read digit by digit — there is no digit
 * recogniser here and there does not need to be one. Sixteen possible
 * answers, each written the same way by the same hands every day, is a
 * closed-vocabulary shape match exactly like the item column, and it
 * reuses the same machinery.
 */
export function menuPriceLabels(menu: MenuItem[]): number[] {
  const seen = new Set<number>();
  for (const m of menu) seen.add(Math.round(m.price * 100) / 100);
  return [...seen].sort((a, b) => a - b);
}

/**
 * Prices that could legitimately appear in the Price column.
 *
 * A line total is a menu price times a small quantity, so the column's
 * vocabulary is wider than the menu's. Capped at a quantity of four:
 * beyond that the products start colliding with each other (2 × ₹25 is
 * ₹50, which is seven other items' unit price) and a wider net stops
 * narrowing anything, which is the only thing this is for.
 */
export function writtenPriceLabels(menu: MenuItem[], maxQty = 4): number[] {
  const base = menuPriceLabels(menu);
  const seen = new Set<number>();
  for (const p of base) {
    for (let q = 1; q <= maxQty; q++) seen.add(Math.round(p * q * 100) / 100);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Snap a loosely-read price to the nearest one the menu can produce.
 *
 * Only snaps when the nearest legal price is clearly nearer than the
 * next one — otherwise a misread ₹35 sitting exactly between ₹30 and
 * ₹40 would be rounded confidently into real money. Ambiguous returns
 * null and the admin types it.
 */
export function snapPrice(
  menu: MenuItem[],
  raw: number | null,
  maxQty = 4,
): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  const legal = writtenPriceLabels(menu, maxQty);
  if (legal.length === 0) return null;

  const sorted = legal
    .map((p) => ({ p, d: Math.abs(p - raw) }))
    .sort((a, b) => a.d - b.d);
  const best = sorted[0];
  const next = sorted[1];
  if (best.d < PRICE_EPSILON) return best.p;
  // Within 15% and at least twice as close as any other legal price.
  if (best.d <= raw * 0.15 && (!next || next.d >= best.d * 2)) return best.p;
  return null;
}

function idsOf(items: MenuItem[]): Set<string> {
  return new Set(items.map((i) => i.id));
}
