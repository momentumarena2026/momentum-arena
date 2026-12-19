/**
 * The in-house register reader: a photograph in, draft rows out.
 *
 * This is the only file here that touches sharp. Everything it calls —
 * raster, grid, signature, candidates — is pure and tested against
 * drawn images, so a bug is either in a tested rule or in this thin
 * layer, never in some untestable middle.
 *
 * Replaces the Groq round trip that used to do this. The reasons are in
 * `candidates.ts`: on this menu the price is the only column that can
 * settle which item a line is, because four item names exist at more
 * than one price and a reader of handwriting — however good — cannot
 * tell those apart. A model was being asked the one question the page
 * cannot answer, while the question it CAN answer went to a cross-check.
 */

import {
  cropGray,
  cropBinary,
  markStrength,
  type Gray,
  type Rect,
} from "./raster";
import { findGrid, rowCells, type Grid } from "./grid";
import { computeSignature, classify, type LabelledSample, type Signature } from "./signature";
import {
  candidatesForLine,
  dominantChoice,
  snapPrice,
  writtenPriceLabels,
  type MenuItem,
  type PriceReading,
} from "./candidates";

/**
 * Working width. Big enough that a digit survives thresholding, small
 * enough that the whole pass stays well inside a serverless function's
 * patience — the cost here is quadratic in width through the integral
 * image and the skew search, so this number matters more than it looks.
 */
const WORK_WIDTH = 1400;

export type ColumnRole = "item" | "qty" | "price" | "time" | "online" | "cash" | "unknown";

export type ReadCell = {
  role: ColumnRole;
  rect: Rect;
};

export type ReadRow = {
  index: number;
  rect: Rect;
  cells: ReadCell[];
  /** Quantity, defaulting to 1 — which is what an unmarked Qty column
   *  means on this register, not "unknown". */
  qty: number;
  qtyConfident: boolean;
  writtenPrice: number | null;
  priceConfident: boolean;
  priceReading: PriceReading;
  payment: "CASH" | "UPI_QR" | "UNPAID" | null;
  /** Items the price allows. Empty when the price could not be read. */
  candidates: MenuItem[];
  /** The matcher's pick from those candidates, or null to ask. */
  cafeItemId: string | null;
  /** True when the pick came from the shop's sales history rather than
   *  from the handwriting, so the screen can say so plainly. */
  fromHistory: boolean;
  /** Internal: looks like the "Item / Qty / Price …" heading line. */
  headingish: boolean;
  confidence: number;
  /** Stored on confirm, so the next page reads better. All three are
   *  kept, not just the item: the price column is what narrows every
   *  row, so a price reader that never learns leaves the matcher with
   *  the whole menu forever and the design never leaves its cold
   *  start. The admin types the price and quantity on the review
   *  screen, which makes them better ground truth than the item — they
   *  are typed values, not a pick from a shortlist. */
  itemSignature: Signature | null;
  priceSignature: Signature | null;
  qtySignature: Signature | null;
  /** PNG data URL of the item cell, shown beside the dropdown. */
  itemCrop: string | null;
  /**
   * The Time cell, as a picture, and whether anything is written in
   * it. The reader does not attempt to READ a time: there is no
   * training data for that column and guessing a booking slot wrong
   * is worse than leaving it blank. The crop lets the admin read
   * their own handwriting at the point they need it, which is only
   * ever on an unpaid row — the slot is how the register identifies
   * WHO owes, since it records a customer by when they were playing
   * rather than by name.
   */
  timeCrop: string | null;
  timeHasInk: boolean;
};

export type ReadResult = {
  rows: ReadRow[];
  grid: Grid;
  /** Roles as assigned, so the overlay can label the columns. */
  roles: ColumnRole[];
  /** True when the page's column-heading row was recognised and left
   *  out, so the screen can say so instead of quietly dropping it. */
  headingSkipped: boolean;
  warning: string | null;
  latencyMs: number;
  /** A PNG of the deskewed page, for drawing the overlay on. */
  pagePng: string | null;
};

/**
 * Which column is which.
 *
 * Assigned by count, from the right. The tick columns are always the
 * last two and the Item column is always the first; what varies between
 * pages is whether a Time column was ruled at all. Anchoring from the
 * right rather than the left means a missing Time column shifts
 * nothing — anchoring from the left would silently slide Price into the
 * Time role and read a booking hour as money.
 */
export function assignRoles(columnCount: number): ColumnRole[] {
  switch (columnCount) {
    case 6:
      return ["item", "qty", "price", "time", "online", "cash"];
    case 5:
      return ["item", "qty", "price", "online", "cash"];
    case 4:
      return ["item", "qty", "price", "unknown"];
    case 3:
      return ["item", "qty", "price"];
    default: {
      const roles = new Array<ColumnRole>(Math.max(0, columnCount)).fill("unknown");
      if (columnCount > 0) roles[0] = "item";
      if (columnCount >= 2) roles[columnCount - 1] = "cash";
      if (columnCount >= 3) roles[columnCount - 2] = "online";
      return roles;
    }
  }
}

export type ReadOptions = {
  menu: MenuItem[];
  /** Confirmed item cells, keyed by cafeItemId. */
  itemSamples: LabelledSample[];
  /** Confirmed price cells, keyed by the price as a string. */
  priceSamples: LabelledSample[];
  /** Confirmed qty cells, keyed by the quantity as a string. */
  qtySamples: LabelledSample[];
};

/**
 * Read a photographed page.
 *
 * Never throws for a bad photograph: a page it cannot segment comes
 * back with no rows and a warning, because the screen still has to show
 * the admin what it saw and let them re-shoot.
 */
export async function readRegisterPage(
  imageDataUrl: string,
  opts: ReadOptions,
): Promise<ReadResult> {
  const started = Date.now();
  const empty = (warning: string): ReadResult => ({
    rows: [],
    grid: { columnRules: [], rows: [], bounds: { x: 0, y: 0, width: 0, height: 0 }, skewDegrees: 0, warning },
    roles: [],
    headingSkipped: false,
    warning,
    latencyMs: Date.now() - started,
    pagePng: null,
  });

  const base64 = imageDataUrl.includes(",") ? imageDataUrl.split(",")[1] : imageDataUrl;
  if (!base64) return empty("No image was received.");

  // ── Loading sharp and decoding are SEPARATE failures ──────────────
  //
  // They were one try/catch, and that cost a live deployment. sharp's
  // native addon has to be named per-route in next.config.ts
  // (outputFileTracingIncludes) or Vercel's tracer leaves the linux
  // binary out of the bundle; this route was not listed, the import
  // threw, and the catch reported "That file could not be opened as an
  // image." The admin reasonably concluded their photograph was bad.
  //
  // That is the SAME conflation that hid the retired Groq model for
  // three months on this very screen — a provider or deployment fault
  // worded as a user fault, with nothing logged because the catch
  // swallowed it. Hence: two catches, two messages, and a console.error
  // in both so the next one shows up in runtime logs instead of being
  // invisible.
  type SharpFn = (typeof import("sharp"))["default"];
  let sharpFn: SharpFn;
  try {
    sharpFn = (await import("sharp")).default;
  } catch (e) {
    console.error("[cafe-register] sharp failed to load", e);
    return empty(
      "The image library is missing from this deployment — this is not your photo. " +
        "sharp must be listed for this route in next.config.ts under outputFileTracingIncludes.",
    );
  }

  let gray: Gray;
  // The width as photographed, kept so a failure can tell the admin
  // which thing to change. See the advice below the grid check.
  let sourceWidth = 0;
  try {
    const bytes = Buffer.from(base64, "base64");
    try {
      sourceWidth = (await sharpFn(bytes).metadata()).width ?? 0;
    } catch {
      // Not worth failing the read over: it only shapes the advice.
    }
    const { data, info } = await sharpFn(bytes)
      // EXIF orientation first. A phone photograph is very often stored
      // sideways with a rotation flag, and every geometric rule below
      // assumes the rules run down the page — without this the column
      // detector looks for verticals in an image that is on its side
      // and finds nothing at all.
      .rotate()
      .greyscale()
      // Scaled TO this width, not merely capped at it. A phone photo
      // that reached us through WhatsApp arrives about 720px wide, and
      // every threshold below is a pixel count tuned at WORK_WIDTH:
      // the binarize window is width/60, a rule has to run 12% of the
      // height. At half the intended size a real page returned ONE
      // column rule and no rows at all, which the admin saw as
      // "couldn't find the ruled columns" on a photograph that was
      // perfectly legible. Upscaling adds no detail, but it puts the
      // page at the size the measurements were written for, which is
      // the thing that was actually missing.
      .resize({ width: WORK_WIDTH })
      .raw()
      .toBuffer({ resolveWithObject: true });
    gray = { data: new Uint8Array(data), width: info.width, height: info.height };
  } catch (e) {
    console.error("[cafe-register] could not decode the upload", e);
    return empty(
      "That file could not be opened as an image. If it came from an iPhone it may be HEIC — " +
        "try sharing it as JPEG.",
    );
  }

  // Geometry, via findGrid — the ONE implementation.
  //
  // This used to call findColumnRules and findRows itself and assemble
  // its own Grid, which is the "two files doing the same job" trap this
  // repo keeps paying for. It cost the register reader its first real
  // page: findGrid had learned to bracket the table with its outer
  // edges and to read rows off the diary's printed rules, and none of
  // that reached production, because the code production actually runs
  // was this copy. It saw five rules where findGrid saw seven, so the
  // Item and Cash columns vanished, the roles shifted, and the payment
  // ticks were never read at all.
  const { grid, binary: bin, gray: straight } = findGrid(gray, { expectedColumns: 6 });
  const columnRules = grid.columnRules;

  // A first column that swallows half the table means the dividers
  // between Item, Qty and Price were never found, and everything that
  // follows is cut from the wrong places.
  //
  // Counting columns does not catch this on its own. The page that
  // prompted the check came back with three columns, which
  // assignRoles happily reads as item / qty / price -- so "item" was
  // the Item, Qty, Price and Time columns together, every crop was a
  // strip of the whole row, and all seventeen rows arrived "not
  // recognised" with nothing to recognise them by. The admin is then
  // invited to retype a whole page by hand against a segmentation
  // that is wrong, which is worse than being turned away: it looks
  // like work in progress rather than a failure.
  //
  // The proportion is the honest test, and it does not depend on
  // guessing how many rules there should be. Measured across the four
  // pages in the fixture set the item column runs 28-33% of the
  // table; the mis-segmented page runs 63%. Nothing sits near the
  // middle, so the bar sits there.
  const span = columnRules[columnRules.length - 1] - columnRules[0];
  const itemShare = span > 0 ? (columnRules[1] - columnRules[0]) / span : 1;
  if (columnRules.length < 3 || itemShare > 0.45) {
    // Name the likeliest cause rather than listing everything the
    // admin might have done wrong. The generic advice -- shoot it flat,
    // fill the frame -- is worse than useless on a photo that was
    // already flat and already filled the frame, which is exactly the
    // case that produced this message in practice: a page sent through
    // WhatsApp, re-encoded down to 720px, where the pen rules are a
    // single pixel wide and break up under thresholding. Nothing about
    // how it was shot would have helped; the compression did it, and
    // telling someone to re-shoot a good photograph sends them to do
    // the one thing that cannot fix it.
    const r = empty(
      sourceWidth > 0 && sourceWidth < 1200
        ? `Couldn't separate the columns, and this photo is only ${sourceWidth}px wide — ` +
          `too small for the thinner pen lines to survive. Send the original from the ` +
          `camera roll rather than a copy forwarded through WhatsApp, which shrinks it. ` +
          `Nothing is shown below because the columns it did find are in the wrong ` +
          `places, and the rows cut from them would be worse than useless.`
        : "Couldn't separate the columns. Shoot the page flat and filling the frame, with the pen lines visible.",
    );
    r.pagePng = await toPng(sharpFn, straight);
    return r;
  }

  const rowRects = grid.rows;
  const roles = assignRoles(columnRules.length - 1);

  const priceLabels = new Set(writtenPriceLabels(opts.menu).map((p) => String(p)));
  const rows: ReadRow[] = [];

  for (let i = 0; i < rowRects.length; i++) {
    const rect = rowRects[i];
    const cellRects = rowCells(grid, rect);
    const cells: ReadCell[] = cellRects.map((r, idx) => ({
      role: roles[idx] ?? "unknown",
      rect: r,
    }));
    const find = (role: ColumnRole) => cells.find((c) => c.role === role)?.rect ?? null;

    // Quantity. An empty Qty cell means one, not unknown — that is how
    // the book is written, and treating blank as unknown would flag
    // most of the page for review over nothing.
    const qtyRect = find("qty");
    const qtySig = qtyRect ? computeSignature(cropBinary(bin, qtyRect)) : null;
    const qtyGuess = qtySig ? classify(qtySig, opts.qtySamples) : null;
    const qty = qtySig ? Number(qtyGuess?.label ?? NaN) : 1;
    const qtyOk = !qtySig || Number.isFinite(qty);

    // Price, against the prices the menu can actually produce.
    const priceRect = find("price");
    const priceSig = priceRect ? computeSignature(cropBinary(bin, priceRect)) : null;
    const priceGuess = priceSig
      ? classify(priceSig, opts.priceSamples, { allowedLabels: priceLabels })
      : null;
    const rawPrice = priceGuess?.label ? Number(priceGuess.label) : null;
    const writtenPrice = snapPrice(opts.menu, rawPrice);

    const effectiveQty = qtyOk && Number.isFinite(qty) && qty > 0 ? Math.round(qty) : 1;
    const priced = candidatesForLine(opts.menu, writtenPrice, effectiveQty);

    // The booking slot. Located, never read — see timeCrop.
    const timeRect = find("time");
    const timeInk = timeRect ? markStrength(bin, timeRect) : 0;

    // Payment, from ink alone. No learning needed and none wanted: a
    // tick is a tick.
    const onlineRect = find("online");
    const cashRect = find("cash");
    const onlineInk = onlineRect ? markStrength(bin, onlineRect) : 0;
    const cashInk = cashRect ? markStrength(bin, cashRect) : 0;
    // Both ticked is a contradiction, not a sum — but only when they
    // are actually comparable.
    //
    // Ticks here are drawn with a flourish and the tail crosses the
    // rule into the next column, so the neighbour reports a mark too.
    // On the real page the one cash sale read 280 ink against 97 that
    // had merely leaked across; calling that a tie threw away the one
    // row on the page that was not a UPI payment. A column carrying
    // twice the ink of the other has plainly won; anything closer is
    // genuinely ambiguous and still refuses, so the admin reads their
    // own handwriting rather than the till charging the wrong method.
    const DECISIVE = 2;

    // NO TICK IN EITHER COLUMN IS A READING, NOT A FAILURE.
    //
    // These three outcomes used to collapse into one `null`, and the
    // difference between them is money:
    //
    //   CASH / UPI_QR   one column plainly won
    //   "UNPAID"        both columns are there and both are empty —
    //                   the sale happened and nobody has paid for it
    //   null            both are ticked comparably, or the columns
    //                   were never found, so the page does not say
    //
    // Treating the second as the third meant an unpaid sale arrived at
    // review looking exactly like an unreadable one, and the admin's
    // only way out was to pick a payment method — recording money that
    // was never taken. An empty pair of boxes is the page stating
    // plainly that this one is still owed.
    const haveTickColumns = onlineRect != null && cashRect != null;
    const payment: "CASH" | "UPI_QR" | "UNPAID" | null =
      onlineInk && cashInk
        ? onlineInk >= cashInk * DECISIVE
          ? "UPI_QR"
          : cashInk >= onlineInk * DECISIVE
            ? "CASH"
            : null
        : onlineInk
          ? "UPI_QR"
          : cashInk
            ? "CASH"
            : haveTickColumns
              ? "UNPAID"
              : null;

    // The item, chosen from what the price allows.
    const itemRect = find("item");
    const itemSig = itemRect ? computeSignature(cropBinary(bin, itemRect)) : null;
    const itemGuess =
      itemSig && priced.ids.size
        ? classify(itemSig, opts.itemSamples, { allowedLabels: priced.ids })
        : itemSig
          ? classify(itemSig, opts.itemSamples)
          : null;

    // A price that leaves exactly one possibility settles the row on
    // its own — there is nothing for the matcher to add, and nothing it
    // could disagree with that would be right.
    const onlyOption = priced.items.length === 1 ? priced.items[0].id : null;

    // Failing that, what the shop's own history says is almost certainly
    // the item at this price. The matcher cannot help on a cold page —
    // it has no handwriting to compare against — but the order book can:
    // four items cost 20 rupees here and one of them is 90% of every 20
    // rupee sale ever recorded. Offered pre-selected and still editable,
    // so the admin confirms rather than searches.
    const likely = onlyOption ? null : dominantChoice(priced.items);

    rows.push({
      index: i,
      rect,
      cells,
      qty: effectiveQty,
      qtyConfident: qtyOk,
      writtenPrice,
      priceConfident: writtenPrice != null,
      priceReading: priced.reading,
      payment,
      candidates: priced.items,
      cafeItemId: onlyOption ?? itemGuess?.label ?? likely?.id ?? null,
      confidence: onlyOption ? 1 : (itemGuess?.confidence ?? (likely ? 0.5 : 0)),
      fromHistory: !onlyOption && !itemGuess?.label && likely != null,
      // Evidence that this row is the column headings rather than a
      // sale. Both tick columns carry ink — they hold the words
      // "Online" and "Cash" — and neither wins, because neither is a
      // tick. Recorded per row; only the FIRST row is ever judged on
      // it, below, so an ambiguous tick further down the page can
      // never delete a sale.
      headingish: onlineInk > 0 && cashInk > 0 && payment === null,
      itemSignature: itemSig,
      priceSignature: priceSig,
      qtySignature: qtySig,
      itemCrop: itemRect ? await toPng(sharpFn, cropGray(straight, padded(itemRect, straight))) : null,
      timeCrop: timeRect ? await toPng(sharpFn, cropGray(straight, padded(timeRect, straight))) : null,
      timeHasInk: timeInk > 0,
    });
  }

  // The page's own column headings are not a sale.
  //
  // Only the first row is ever eligible, and only on the evidence
  // above — a heading has writing in BOTH tick columns ("Online" and
  // "Cash") and so resolves to no payment method, where a real row has
  // one tick that plainly wins. Judging later rows the same way would
  // let a genuinely ambiguous tick silently delete a sale, which is a
  // far worse failure than showing one row too many.
  let headingSkipped = false;
  if (rows.length > 1 && rows[0].headingish) {
    rows.shift();
    rows.forEach((r, n) => (r.index = n));
    headingSkipped = true;
  }

  return {
    rows,
    grid,
    roles,
    headingSkipped,
    warning: grid.warning,
    latencyMs: Date.now() - started,
    pagePng: await toPng(sharpFn, straight),
  };
}

/** A couple of pixels of margin, so the crop shown to the admin does not
 *  shave the tops off letters that sat against the rule. */
function padded(rect: Rect, img: Gray): Rect {
  const pad = 3;
  const x = Math.max(0, rect.x - pad);
  const y = Math.max(0, rect.y - pad);
  return {
    x,
    y,
    width: Math.min(img.width - x, rect.width + pad * 2),
    height: Math.min(img.height - y, rect.height + pad * 2),
  };
}

async function toPng(sharpFn: (typeof import("sharp"))["default"], img: Gray): Promise<string | null> {
  if (img.width <= 0 || img.height <= 0) return null;
  try {
    const png = await sharpFn(Buffer.from(img.data), {
      raw: { width: img.width, height: img.height, channels: 1 },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}
