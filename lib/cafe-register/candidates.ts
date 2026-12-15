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

export type MenuItem = { id: string; name: string; price: number };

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
    .sort((a, b) => a.name.localeCompare(b.name));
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
