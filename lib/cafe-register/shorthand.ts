/**
 * The order book's own conventions, written down.
 *
 * Nobody designed these — they are what the counter staff actually
 * write, recovered by reading 42 photographed pages out of the shop's
 * WhatsApp group. They are kept in code rather than in a comment
 * because they are the authority used to LABEL training data: when a
 * page is turned into `CafeCellSample` rows, this file decides which
 * menu item a line of handwriting meant.
 *
 * What this is NOT: the reader does not use it to read a page. There is
 * no OCR here and none is wanted — the reader matches cell SHAPES
 * against confirmed examples. A rule keyed on text can only be applied
 * once something has produced text, which at runtime is the admin
 * confirming a row, and offline is this file plus a transcript.
 *
 * ── THE CONVENTIONS ──────────────────────────────────────────────────
 *
 * 1. THE PRICE COLUMN HOLDS THE LINE TOTAL, NOT THE UNIT PRICE.
 *    This is the one that changes arithmetic rather than vocabulary.
 *    Confirmed on six independent lines: `WB x3 = 60`, `x2 = 40`,
 *    `x4 = 80` against a 20 rupee bottle; `Burger Cheese x2 = 200`
 *    against a 100 rupee burger; `Thums up x2 = 40`; `Diet Coke x2 =
 *    140`. `candidatesForLine` already divides by the quantity, so the
 *    reader is right about this — but only once it can READ the
 *    quantity. Until the QTY column is taught, every row is taken as
 *    one unit and a multi-item line is looked up at the wrong price,
 *    which is why teaching QTY matters more than its two digits
 *    suggest.
 *
 * 2. AN ITEM CELL CAN CARRY A TRAILING TAG, WHICH IS NOT PART OF THE
 *    ITEM. Seen as a bracketed code — (P), (C), (CC), (CP), (F), (CF)
 *    — and sometimes as a Devanagari word, e.g. "W.B कमेटी". The codes
 *    look like court or sport markers and the Devanagari ones like a
 *    customer, but their MEANING is not needed to read the order: what
 *    matters is that the tag is stripped before the name is matched.
 *    Treating it as part of the name is how "W.B (CC)" fails to find a
 *    water bottle.
 *
 * 3. THE WRITTEN NAME IS NOT THE MENU NAME. "W.B" is a Water Bottle,
 *    "B. Maggi" is a Butter Maggi, "Curls Chip" is Curls. The trap
 *    worth naming is "Coke", which the staff write for COCA COLA at
 *    20 rupees — while the menu also carries a different item
 *    literally called "Coke" at 40. Matching the written word against
 *    menu names directly gets that one wrong every time, silently and
 *    for twice the money.
 *
 * 4. THE PRICE DECIDES BETWEEN SAME-NAMED ITEMS. "Thums Up" exists on
 *    the menu at 20, 40, 50 and 85; "Sprite" at 20, 50 and 85; "Diet
 *    Coke" at 50 and, as a can, at 70. The shorthand narrows to a
 *    name, and the unit price picks the row. Where it cannot — "Chips"
 *    written against 60, which is both Curls and Natkhat — the answer
 *    is to leave it to the human, not to guess.
 */

/** One written form, and what it means. */
export type ShorthandRule = {
  /** The handwriting, as written. Matched after normalising. */
  written: string;
  /**
   * The menu item's `name` exactly as it appears in `CafeItem`, or
   * several names when one written word covers a FAMILY and the price
   * is what picks a member of it.
   *
   * A family is not a convenience, it is the only correct shape for
   * some of these. "Chips" is written for four different packets, and
   * a rule pinning it to one name plus a price hint resolved a line
   * reading 48 to the 47-rupee Chips rather than to Lays Chips — the
   * hint overrode the figure actually on the page. The price on the
   * page always wins; the family just says which rows it may pick
   * from.
   */
  item: string | string[];
  /**
   * A last-resort tiebreak used ONLY when the line gives no usable
   * price. Never overrides a price that was written down.
   */
  unitPrice?: number;
};

/**
 * Strip a trailing tag from an item cell (convention 2).
 *
 * Deliberately only TRAILING, and only a short bracketed code. A
 * bracket in the middle of a name, or a long parenthetical, is far
 * more likely to be part of what was ordered than a court marker.
 */
/**
 * The sport tag at the end of an item cell, and what it means.
 *
 * `W.B (P)`, `Plain Maggie (CP)`, `Chips (CF)`. These are NOT free or
 * complimentary markers — that reading was checked and it is wrong,
 * which matters, because treating them that way would have stopped the
 * till billing real sales.
 *
 * They identify WHICH booking bought the item. Several courts run the
 * same hour — the cricket ground, the football turf and the pickleball
 * court can all be booked 7-8pm — so a time alone does not say whose
 * order it was. The sport is the other half of that address, and the
 * two together are how the register names a customer: by what they
 * were playing and when, never by name.
 *
 * That makes the tag worth far more than its two letters on an UNPAID
 * row, where "who owes this?" is the entire question.
 *
 * A two-letter tag is two sports, for a group that booked both.
 * Anything not listed here is surfaced to the admin rather than
 * guessed at or dropped: an unknown tag on an unpaid row is a due
 * nobody can place, and silently discarding it is how that goes
 * unnoticed.
 */
export type RowSport = "CRICKET" | "FOOTBALL" | "PICKLEBALL";

const SPORT_TAGS: Record<string, RowSport[]> = {
  P: ["PICKLEBALL"],
  C: ["CRICKET"],
  F: ["FOOTBALL"],
  CP: ["CRICKET", "PICKLEBALL"],
  CF: ["CRICKET", "FOOTBALL"],
  PF: ["PICKLEBALL", "FOOTBALL"],
};

export type RowTag = {
  /** The letters as written, uppercased. Null when there was no tag. */
  tag: string | null;
  /** The sports it names. Empty when the tag is not one we know. */
  sports: RowSport[];
  /** A tag was written and it is not one we recognise. */
  unknown: boolean;
};

/** Read the sport tag without removing it. */
export function readRowTag(raw: string): RowTag {
  const m = raw.match(/[([{]\s*([A-Za-z]{1,3})\s*[)\]}]?\s*$/u);
  if (!m) return { tag: null, sports: [], unknown: false };
  const tag = m[1].toUpperCase();
  const sports = SPORT_TAGS[tag];
  return { tag, sports: sports ?? [], unknown: !sports };
}

/** How a sport tag reads to a human, for a note or a chip. */
export function describeSports(sports: RowSport[]): string {
  const pretty: Record<RowSport, string> = {
    CRICKET: "Cricket",
    FOOTBALL: "Football",
    PICKLEBALL: "Pickleball",
  };
  return sports.map((s) => pretty[s]).join(" + ");
}

export function stripRowTags(raw: string): string {
  let out = raw;
  // Bracketed codes, possibly several, possibly unclosed — the staff
  // write "W.B (CP" about as often as they close it.
  out = out.replace(/[([{]\s*[A-Za-z]{1,3}\s*[)\]}]?\s*$/u, " ");
  // A Devanagari word anywhere: no menu item is written in Devanagari,
  // so its presence is always a tag and never part of the name.
  out = out.replace(/[ऀ-ॿ]+/gu, " ");
  return out.trim();
}

/** Reduce handwriting to something comparable: no case, no punctuation. */
export function normaliseWritten(raw: string): string {
  return stripRowTags(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * The vocabulary, as actually written in the book.
 *
 * Ordered longest-written-form first at match time, so "thumsupcan"
 * cannot be swallowed by "thumsup".
 */
export const SHORTHAND: ShorthandRule[] = [
  // Water, which is most of the book.
  { written: "W.B", item: "Water Bottle" },
  { written: "WB", item: "Water Bottle" },
  { written: "Water Bottle", item: "Water Bottle" },

  // Colas. "Coke" means Coca Cola at 20 — see convention 3 — but the
  // menu also has a row literally called "Coke" at 40, so both are in
  // the family and the figure on the page decides which.
  { written: "Coke", item: ["Coca Cola", "Coke"], unitPrice: 20 },
  { written: "Coca Cola", item: "Coca Cola" },
  { written: "Thums Up Can", item: "Thums Up Can" },
  { written: "Thums UP Can", item: "Thums Up Can" },
  { written: "Thums Up", item: "Thums Up" },
  { written: "Thums", item: "Thums Up" },
  { written: "Thums 1L", item: "Thums Up", unitPrice: 50 },
  { written: "Diet Coke Can", item: "Diet Coke Can" },
  { written: "Diet Coke", item: "Diet Coke" },
  { written: "Sprite Can", item: "Sprite Can" },
  { written: "Sprite", item: "Sprite" },
  { written: "Limca Can", item: "Limca Can" },
  { written: "Limca", item: "Limca" },
  { written: "Fanta Can", item: "Fanta Can" },
  { written: "Fanta", item: "Fanta" },
  { written: "Sting", item: "Sting" },
  { written: "Banta", item: "Banta Jeera" },
  { written: "Banta Jeera", item: "Banta Jeera" },

  // Packets. "Chips" alone is genuinely ambiguous at 60 and is left to
  // the price, which is why there is no unitPrice on it.
  { written: "Lays Chips", item: "Lays Chips" },
  { written: "Natkhat Chip", item: "Natkhat" },
  { written: "Natkhat", item: "Natkhat" },
  { written: "Curls Chip", item: "Curls" },
  { written: "Curls", item: "Curls" },
  { written: "Chips", item: ["Chips", "Lays Chips", "Curls", "Natkhat"] },
  { written: "Blue chips", item: "Blue chips" },
  { written: "Green chips", item: "Green chips" },
  { written: "Orange chips", item: "Orange chips" },

  // Kitchen.
  { written: "B. Maggi", item: "Butter Maggi" },
  { written: "B. Maggie", item: "Butter Maggi" },
  { written: "Butter Maggi", item: "Butter Maggi" },
  { written: "Plain Maggie", item: "Plain Maggi" },
  { written: "Plain Maggi", item: "Plain Maggi" },
  { written: "Cheese Maggi", item: "Cheese Maggi" },
  {
    written: "Sandwich",
    item: ["Veg Club Sandwich", "Grilled Veg Sandwich", "Grilled Veg Cheese Sandwich"],
  },
  { written: "Burger Cheese", item: "Cheese Burger" },
  { written: "Cheese Burger", item: "Cheese Burger" },
  { written: "Veg Burger", item: "Veg Burger" },
  { written: "Fries", item: "Plain Fries" },
  { written: "Plain Fries", item: "Plain Fries" },
  { written: "Brownie", item: "Brownie" },
  { written: "Kulhad Chai", item: "Kulhad Chai" },
  { written: "Chai", item: "Kulhad Chai" },
];

export type MenuRow = { id: string; name: string; price: number };

export type Resolution =
  | { ok: true; item: MenuRow }
  | { ok: false; reason: string; candidates: MenuRow[] };

/**
 * Which menu item a written line meant.
 *
 * `unitPrice` is the LINE TOTAL divided by the quantity (convention 1);
 * callers must do that division, because only they know the quantity.
 *
 * Refuses rather than guesses. A wrong label is worse here than no
 * label at all: it does not merely fail to help, it teaches the matcher
 * that one item's handwriting belongs to another, and every later page
 * inherits the mistake.
 */
export function resolveShorthand(
  written: string,
  unitPrice: number | null,
  menu: MenuRow[],
): Resolution {
  const key = normaliseWritten(written);
  if (!key) return { ok: false, reason: "nothing written", candidates: [] };

  // Longest written form first, so "thumsupcan" beats "thumsup".
  const rules = [...SHORTHAND].sort(
    (a, b) => normaliseWritten(b.written).length - normaliseWritten(a.written).length,
  );
  const hit = rules.find((r) => normaliseWritten(r.written) === key);
  if (!hit) return { ok: false, reason: `no rule for "${written}"`, candidates: [] };

  const family = (Array.isArray(hit.item) ? hit.item : [hit.item]).map((n) => n.toLowerCase());
  const named = menu.filter((m) => family.includes(m.name.toLowerCase()));
  if (named.length === 0) {
    return { ok: false, reason: `menu has no item called "${family.join('" or "')}"`, candidates: [] };
  }
  if (named.length === 1) return { ok: true, item: named[0] };

  // Several rows in reach: the price on the page decides (convention
  // 4). The rule's own hint is consulted only when the line gave no
  // price at all, never in place of one.
  const wanted = unitPrice ?? hit.unitPrice ?? null;
  if (wanted == null) {
    return { ok: false, reason: `"${written}" could be any of several items`, candidates: named };
  }
  const priced = named.filter((m) => Math.abs(m.price - wanted) < 0.01);
  if (priced.length === 1) return { ok: true, item: priced[0] };
  if (priced.length === 0) {
    return {
      ok: false,
      reason: `"${written}" has no menu row at ₹${wanted}`,
      candidates: named,
    };
  }
  return {
    ok: false,
    reason: `"${written}" matches ${priced.length} items at ₹${wanted}`,
    candidates: priced,
  };
}
