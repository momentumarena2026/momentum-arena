/**
 * One implementation of "read a page and log the upload", for both the
 * web review screen and the phone.
 *
 * It lives here rather than in the server action because the two callers
 * authenticate differently — a cookie session on the web, a bearer token
 * on mobile — and the shared part starts AFTER that check. Putting it in
 * the `"use server"` file would mean either duplicating it (the previous
 * arrangement, and exactly the drift hazard this repo keeps parity tests
 * for) or exporting a function that takes an admin id, which in a
 * `"use server"` file is a public endpoint that accepts whose authority
 * to act under. That is not a shortcut worth taking.
 *
 * So: each surface proves who the caller is, then hands the id here.
 */

import { Prisma } from "@prisma/client";
import BUNDLED from "../../prisma/seed-data/cafe-register-samples.json";
import { db } from "@/lib/db";
import { readRegisterPage, type ReadRow } from "./read";
import {
  deserializeSignature,
  serializeSignature,
  SIGNATURE_VERSION,
  type LabelledSample,
} from "./signature";
import { priceMismatch, type MenuItem } from "./match";

export interface ReviewRow {
  /** Position on the page. The key the confirm step uses to find this
   *  row's stored descriptors again. */
  index: number;
  cafeItemId: string | null;
  itemName: string | null;
  /** How the item was arrived at, for the badge on the row.
   *  "usually-sold" means nothing read the handwriting — the shop's
   *  own order history says this item is nearly always the one at this
   *  price. Worth its own badge precisely because it is a prior and
   *  not a reading, so the admin knows to glance at the crop. */
  source: "price-only" | "learned" | "usually-sold" | "none";
  confidence: number;
  /** The items this row's price allows. The dropdown's contents. */
  candidates: MenuItem[];
  qty: number;
  writtenPrice: number | null;
  /** Whether the written figure was read as a line total or a unit price. */
  priceReading: "line-total" | "unit" | "unknown";
  payment: "CASH" | "UPI_QR" | "UNPAID" | null;
  priceWarning: { expected: number; written: number } | null;
  /** PNG of the handwritten item cell, shown beside the dropdown so the
   *  admin checks the writing rather than trusting a transcription. */
  itemCrop: string | null;
  /** The Time cell as a picture, and whether anything is in it. The
   *  reader locates this column but never reads it; the admin does,
   *  and only on an unpaid row. */
  timeCrop: string | null;
  timeHasInk: boolean;
  /** The slot, as the admin reads it off timeCrop. Never filled by
   *  the reader — see timeCrop for why it does not guess. */
  writtenTime: string | null;
  /**
   * The sport tag at the end of the item cell — (P), (C), (CP), (F) —
   * which says WHICH booking bought this, since several courts run the
   * same hour. Read by the admin off itemCrop, which is already on
   * screen beside it; the reader matches cell SHAPES and never reads
   * text, so it cannot pull the letters out on its own.
   */
  sport: string | null;
}

export interface ExtractResult {
  uploadId: string | null;
  rows: ReviewRow[];
  error: string | null;
  /** Rows resolved with no help — the number that should climb. */
  autoMatched: number;
  /** True when the page's column-heading row was recognised and left
   *  out, so the screen says so rather than dropping it silently. */
  headingSkipped: boolean;
  latencyMs: number;
  /** The deskewed page and the grid found on it, for the overlay. A
   *  human glancing at the drawn columns is the only check that
   *  reliably catches a mis-segmented photograph. */
  pagePng: string | null;
  overlay: {
    columnRules: number[];
    rows: { y: number; height: number }[];
    roles: string[];
    width: number;
    height: number;
  } | null;
  /** How many labelled cells the matcher had to work with. Makes the
   *  cold start legible instead of looking like a broken feature. */
  taught: { items: number; prices: number; quantities: number };
}

/** What is kept server-side between extract and confirm. The client
 *  never carries descriptors back: it returns a row index and a
 *  decision, and the server pairs that with what it measured itself. */
export type StoredCell = {
  index: number;
  item: string | null;
  price: string | null;
  qty: string | null;
  crop: string | null;
};

/**
 * The samples the reader ships with, before anyone has approved a page.
 *
 * Built from four photographed register pages by
 * scripts/build-cafe-register-samples.ts and committed as JSON. They
 * exist because the matcher learns ONLY from approved pages, so a
 * fresh database knows nothing: every row arrives blank and the shop
 * types its way through roughly seven pages before the screen starts
 * filling itself in. That is a poor first impression of a feature whose
 * whole promise is that it saves typing.
 *
 * Read from the repo rather than seeded into the database on purpose.
 * A seeding job needs credentials and someone with the rights to run
 * it, and until it is run the screen reads "Handwriting it knows (0)"
 * with no hint that 114 samples are sitting in the tree. Shipping them
 * with the deploy removes the step that was not happening.
 *
 * They carry NO crop image, so the audit panel keeps showing only what
 * this venue actually approved — a built-in sample cannot be eyeballed
 * the way an approved one can, and pretending otherwise would put
 * unreviewable rows in a list whose point is that it is reviewable.
 */
type BundledSample = {
  kind: "ITEM" | "PRICE" | "QTY";
  label?: string;
  itemName?: string;
  itemPrice?: number;
  version: number;
  signature: string;
};

// Imported statically, not require()d. A require inside the bundle can
// fail at runtime in ways a try/catch then swallows — which would hand
// back an empty head start and silently recreate the very bug this
// fixes, with the screen reading zero and nothing to show why. A static
// import is resolved at build time: if the file is missing or
// malformed, the build fails loudly instead.
function bundledSamples(): BundledSample[] {
  return BUNDLED.samples as BundledSample[];
}

/**
 * How many built-in samples back this menu, for the audit panel to own
 * up to. Resolving against the menu matters: an item renamed or
 * repriced here silently drops its head start, and the panel should
 * say 97 rather than 114 when that happens.
 */
export function countBundledSamples(menu: { name: string; price: number }[]): number {
  const known = new Set(menu.map((m) => `${m.name.toLowerCase()}|${m.price}`));
  return bundledSamples().filter(
    (s) =>
      s.version === SIGNATURE_VERSION &&
      (s.kind !== "ITEM" || known.has(`${(s.itemName ?? "").toLowerCase()}|${s.itemPrice}`)),
  ).length;
}

export async function loadSamples(
  menu: { id: string; name: string; price: number }[],
): Promise<{
  items: LabelledSample[];
  prices: LabelledSample[];
  quantities: LabelledSample[];
}> {
  const rows = await db.cafeCellSample.findMany({
    where: { version: SIGNATURE_VERSION },
    select: { kind: true, label: true, signature: true },
    // A cap, because this is loaded on every upload and the set only
    // grows. Newest first so recent handwriting wins if the staff
    // change — the oldest samples are the least like today's page.
    orderBy: { createdAt: "desc" },
    take: 4000,
  });
  const out = {
    items: [] as LabelledSample[],
    prices: [] as LabelledSample[],
    quantities: [] as LabelledSample[],
  };
  const seen = new Set<string>();
  const add = (kind: string, label: string, raw: string) => {
    // Deduplicated on (kind, label, signature). The matcher is a
    // weighted vote, so a duplicate is not merely a wasted row — it
    // lets one page out-vote the shop's whole history.
    const key = `${kind}|${label}|${raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    const signature = deserializeSignature(raw);
    if (!signature) return;
    const sample = { label, signature };
    if (kind === "ITEM") out.items.push(sample);
    else if (kind === "PRICE") out.prices.push(sample);
    else if (kind === "QTY") out.quantities.push(sample);
  };

  // This venue's own approved pages first: they are this handwriting,
  // on this register, and they beat anything shipped in the box.
  for (const r of rows) add(r.kind, r.label, r.signature);

  // Then the head start. ITEM labels are stored as CafeItem ids, which
  // are per-environment cuids, so the bundled file carries each item's
  // NAME AND PRICE and they are resolved against the live menu here.
  // An item that no longer exists at that price is skipped rather than
  // attached to whichever row now holds the name.
  const byNamePrice = new Map(
    menu.map((m) => [`${m.name.toLowerCase()}|${m.price}`, m.id]),
  );
  for (const b of bundledSamples()) {
    if (b.version !== SIGNATURE_VERSION) continue;
    if (b.kind === "ITEM") {
      const id = byNamePrice.get(`${(b.itemName ?? "").toLowerCase()}|${b.itemPrice}`);
      if (id) add("ITEM", id, b.signature);
    } else if (b.label) {
      add(b.kind, b.label, b.signature);
    }
  }
  return out;
}

export function storedCells(rows: ReadRow[]): StoredCell[] {
  return rows.map((r) => ({
    index: r.index,
    item: r.itemSignature ? serializeSignature(r.itemSignature) : null,
    // The price cell matters MOST, not least. It is what narrows every
    // row to a handful of items, so if it never learns the matcher
    // faces the whole menu on every line forever and the cold start
    // never ends. It is also the easiest column to teach, because the
    // admin types the figure rather than picking it from a list.
    price: r.priceSignature ? serializeSignature(r.priceSignature) : null,
    qty: r.qtySignature ? serializeSignature(r.qtySignature) : null,
    crop: r.itemCrop,
  }));
}

/**
 * Read a photographed page, narrow each row to its candidates, and log
 * the upload. Creates nothing — a human still approves every row.
 *
 * `adminId` is whoever the CALLER has already authenticated. Nothing
 * here re-checks that, which is why this file is not reachable from a
 * browser.
 */
/**
 * The menu, each item carrying how many units it has actually sold.
 *
 * Shared by the reader and by the page that renders the dropdowns, so
 * the order the admin sees cannot drift from the order the reader
 * reasoned about. They were two queries and only one of them knew
 * about the sales history, which meant the list arrived sorted by
 * popularity and then re-sorted itself alphabetically the first time
 * anybody edited a price.
 */
export async function loadMenuWithHistory(): Promise<MenuItem[]> {
  const [rawMenu, history] = await Promise.all([
    db.cafeItem.findMany({
      where: { isAvailable: true },
      select: { id: true, name: true, price: true },
      orderBy: { name: "asc" },
    }),
    // Sixty days keeps it current: an item dropped from the rotation
    // stops steering the list within two months, and a new one earns
    // its place as soon as it sells.
    db.cafeOrderItem.groupBy({
      by: ["cafeItemId"],
      _sum: { quantity: true },
      where: { order: { createdAt: { gt: new Date(Date.now() - 60 * 24 * 3600 * 1000) } } },
    }),
  ]);
  const sold = new Map(history.map((h) => [h.cafeItemId, h._sum.quantity ?? 0]));
  return rawMenu.map((m) => ({ ...m, popularity: sold.get(m.id) ?? 0 }));
}

export async function extractRegisterPage(
  imageDataUrl: string,
  adminId: string,
): Promise<ExtractResult> {
  const menu = await loadMenuWithHistory();
  const samples = await loadSamples(menu);
  const byId = new Map(menu.map((m) => [m.id, m]));

  const read = await readRegisterPage(imageDataUrl, {
    menu,
    itemSamples: samples.items,
    priceSamples: samples.prices,
    qtySamples: samples.quantities,
  });

  const rows: ReviewRow[] = read.rows.map((r) => {
    const item = r.cafeItemId ? (byId.get(r.cafeItemId) ?? null) : null;
    return {
      index: r.index,
      cafeItemId: r.cafeItemId,
      itemName: item?.name ?? null,
      source: !r.cafeItemId
        ? "none"
        : r.candidates.length === 1
          ? "price-only"
          : r.fromHistory
            ? "usually-sold"
            : "learned",
      confidence: r.confidence,
      candidates: r.candidates,
      qty: r.qty,
      writtenPrice: r.writtenPrice,
      priceReading: r.priceReading,
      payment: r.payment,
      priceWarning: priceMismatch(r.writtenPrice, r.qty, item),
      itemCrop: r.itemCrop,
      timeCrop: r.timeCrop,
      timeHasInk: r.timeHasInk,
      writtenTime: null,
      sport: null,
    };
  });

  const autoMatched = rows.filter((r) => r.cafeItemId != null).length;

  // Logged before anything is created, so a page that was read and then
  // abandoned is still visible — those are the ones worth looking at.
  // The descriptors ride along in rawResult, which is how the confirm
  // step learns without the client ever handling them.
  // Pages that were read and then abandoned keep their crops too, and
  // nothing ever confirmed them, so nothing ever cleared them. Swept
  // here, on the next upload, rather than on a schedule: a cron tight
  // enough to matter would hold the Neon compute awake and cost more
  // than the rows it deletes (see docs/NEON-COMPUTE-COST.md). This
  // runs only when someone is already using the feature, which is
  // exactly when the rows are being made.
  //
  // A week is long enough that a page left open over a weekend can
  // still be confirmed, and short enough that the column does not
  // become an archive of photographs of a paper book.
  await db.cafeRegisterUpload
    .updateMany({
      where: {
        createdAt: { lt: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
        // Already-cleared rows are skipped so the sweep touches only
        // what it needs to; Prisma spells "json is not null" this way.
        rawResult: { not: Prisma.DbNull },
      },
      data: { rawResult: Prisma.DbNull },
    })
    .catch(() => null);

  const upload = await db.cafeRegisterUpload
    .create({
      data: {
        // The photograph itself is still not stored: it is a page of a
        // paper book that stays in the cafe. Only single-cell crops are
        // kept, and only on confirm — see CafeCellSample's own note.
        imageUrl: "",
        rawResult: { cells: storedCells(read.rows) } as never,
        rowCount: rows.length,
        autoMatchedCount: autoMatched,
        uploadedByAdminId: adminId,
        error: read.warning,
        latencyMs: read.latencyMs,
      },
      select: { id: true },
    })
    .catch(() => null);

  return {
    uploadId: upload?.id ?? null,
    rows,
    error: read.warning,
    autoMatched,
    headingSkipped: read.headingSkipped,
    latencyMs: read.latencyMs,
    pagePng: read.pagePng,
    overlay: read.grid.columnRules.length
      ? {
          columnRules: read.grid.columnRules,
          rows: read.grid.rows.map((r) => ({ y: r.y, height: r.height })),
          roles: read.roles,
          width: read.grid.bounds.x + read.grid.bounds.width,
          height: read.grid.bounds.y + read.grid.bounds.height,
        }
      : null,
    taught: {
      items: samples.items.length,
      prices: samples.prices.length,
      quantities: samples.quantities.length,
    },
  };
}

/**
 * Store each approved cell against what the human said it was.
 *
 * Every row teaches, not just the corrected ones: a row the price
 * happened to settle on its own is still a free, correctly-labelled
 * example of that handwriting, and it is the one that makes the NEXT
 * crowded-price row readable. Refusing to learn from easy rows is why
 * the cold start would otherwise never end.
 *
 * Descriptors come from what the server measured during extract, read
 * back out of the upload row. The client is never trusted with them.
 */
/**
 * How many crops to keep per label.
 *
 * The crop exists so a human can audit the matcher by eye — "these
 * four pictures are what it thinks Lays Chips looks like" is checkable
 * in a glance, and a mislabelled one is obvious. Four is enough for
 * that. The five hundredth picture of a water bottle proves nothing
 * the first four did not, and the descriptor is what actually does the
 * matching, so beyond this the sample is stored without one.
 *
 * This is what bounds crop storage by MENU SIZE rather than by how
 * many pages the shop has ever uploaded.
 */
const CROPS_PER_LABEL = 4;

export async function learnFromPage(
  uploadId: string | null,
  rows: { index: number; cafeItemId: string; qty: number; writtenPrice: number | null }[],
  adminId: string,
): Promise<number> {
  if (!uploadId || rows.length === 0) return 0;

  const upload = await db.cafeRegisterUpload
    .findUnique({ where: { id: uploadId }, select: { rawResult: true } })
    .catch(() => null);
  const cells = (upload?.rawResult as { cells?: StoredCell[] } | null)?.cells;
  if (!Array.isArray(cells)) return 0;

  const byIndex = new Map(cells.map((c) => [c.index, c]));
  let learned = 0;

  // Everything already known about the labels on this page, fetched
  // once. Two things are decided from it, and both exist to stop the
  // table growing for no gain:
  //
  //   DUPLICATES are skipped. A page uploaded twice, or eighteen water
  //   bottles on one page, used to insert eighteen identical rows. That
  //   is not merely wasted storage: the matcher is a weighted vote, so
  //   a duplicated sample votes twice and lets one page out-shout the
  //   shop's whole history.
  //
  //   CROPS are capped per label, see CROPS_PER_LABEL.
  const labels = new Set<string>();
  for (const r of rows) {
    labels.add(`ITEM|${r.cafeItemId}`);
    if (r.writtenPrice != null) labels.add(`PRICE|${r.writtenPrice}`);
    labels.add(`QTY|${r.qty}`);
  }
  const known = await db.cafeCellSample
    .findMany({
      where: {
        OR: [...labels].map((l) => {
          const [kind, ...rest] = l.split("|");
          return { kind, label: rest.join("|") };
        }),
      },
      select: { kind: true, label: true, signature: true, crop: true },
    })
    .catch(() => []);

  const seen = new Set(known.map((k) => `${k.kind}|${k.label}|${k.signature}`));
  const cropCount = new Map<string, number>();
  for (const k of known) {
    if (k.crop) cropCount.set(`${k.kind}|${k.label}`, (cropCount.get(`${k.kind}|${k.label}`) ?? 0) + 1);
  }

  const store = async (
    kind: "ITEM" | "PRICE" | "QTY",
    label: string,
    serialized: string | null,
    crop: string | null,
  ) => {
    if (!serialized) return;
    const signature = deserializeSignature(serialized);
    if (!signature) return;

    const key = `${kind}|${label}|${serialized}`;
    if (seen.has(key)) return; // already taught, exactly
    seen.add(key);

    const labelKey = `${kind}|${label}`;
    const haveCrops = cropCount.get(labelKey) ?? 0;
    const keepCrop = crop && haveCrops < CROPS_PER_LABEL ? crop : null;
    if (keepCrop) cropCount.set(labelKey, haveCrops + 1);

    try {
      await db.cafeCellSample.create({
        data: {
          kind,
          label,
          version: signature.version,
          signature: serialized,
          crop: keepCrop,
          uploadId,
          createdBy: adminId,
        },
      });
      learned++;
    } catch {
      // One unstored sample must not lose the orders already made.
    }
  };

  for (const row of rows) {
    const cell = byIndex.get(row.index);
    if (!cell) continue;
    // The crop is kept only for the item cell. A price or a quantity is
    // a number the admin typed; there is nothing to audit by eye later,
    // and storing a picture of every digit would grow without buying
    // anything. The descriptor is enough to match against.
    await store("ITEM", row.cafeItemId, cell.item, cell.crop);
    if (row.writtenPrice != null && Number.isFinite(row.writtenPrice)) {
      await store("PRICE", String(row.writtenPrice), cell.price, null);
    }
    await store("QTY", String(row.qty), cell.qty, null);
  }

  // The descriptors and crops in rawResult have now done their one job:
  // carrying the cells from the read step to this one without the
  // browser ever handling them. Kept, they would be a second copy of
  // every crop on every page ever uploaded, forever. The counts and the
  // order ids stay — those are the record worth having.
  await db.cafeRegisterUpload
    .update({ where: { id: uploadId }, data: { rawResult: Prisma.DbNull } })
    .catch(() => null);

  return learned;
}
