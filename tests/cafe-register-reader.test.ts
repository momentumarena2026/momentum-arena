/**
 * The reader end to end, through sharp.
 *
 * The other suite tests the rules on hand-drawn buffers. This one goes
 * through the whole path a photograph takes — JPEG encode, EXIF-aware
 * decode, greyscale, downscale, deskew, segment, describe — because
 * every one of those steps has destroyed a working algorithm at some
 * point, and a pure-function test cannot see any of them.
 *
 * The second half is the part that matters most: it teaches the reader
 * from its own first pass, the way an admin confirming a page does, then
 * reads the SAME page again and requires that the rows now resolve. If
 * that loop does not close, the feature has no path out of its cold
 * start, and nothing else here would have told us.
 */
import test from "node:test";
import { atPrice, dominantChoice } from "../lib/cafe-register/candidates";
import assert from "node:assert/strict";
import sharp from "sharp";

import { readRegisterPage } from "../lib/cafe-register/read";
import type { MenuItem } from "../lib/cafe-register/candidates";

/** The staging menu's awkward shape: the same NAME at three prices. */
const MENU: MenuItem[] = [
  { id: "wb20", name: "Water Bottle", price: 20 },
  { id: "sprite20", name: "Sprite", price: 20 },
  { id: "thums20", name: "Thums Up", price: 20 },
  { id: "coke", name: "Coca Cola", price: 20 },
  { id: "limca", name: "Limca", price: 20 },
  { id: "sting", name: "Sting", price: 20 },
  { id: "lays", name: "Lays Chips", price: 48 },
  { id: "maggi", name: "Plain Maggi", price: 50 },
  { id: "spritecan", name: "Sprite Can", price: 50 },
  { id: "thumscan", name: "Thums Up Can", price: 50 },
  { id: "curls", name: "Curls", price: 60 },
  { id: "natkhat", name: "Natkhat", price: 60 },
  { id: "sprite85", name: "Sprite", price: 85 },
];

const W = 1200;
const H = 760;
/** Item | Qty | Price | Time | Online | Cash — seven rules, six columns. */
const COLS = [60, 420, 570, 750, 960, 1070, 1160];
const ROWS = 12;

/**
 * Draw a register page: pen rules, a word per cell, a payment tick, and
 * a lighting gradient across it. The gradient is not decoration — it is
 * the defect that actually arrives, a hand shadowing one side of the
 * book, and the one that breaks a global threshold.
 */
function drawPage(): Uint8Array {
  const d = new Uint8Array(W * H).fill(246);
  const top = 60;
  const bottom = top + ROWS * 52 + 10;
  for (const x of COLS) {
    for (let y = top; y < bottom; y++) {
      for (let t = 0; t < 3; t++) d[y * W + x + t] = 28;
    }
  }
  const word = (x: number, y: number, w: number, h: number, seed: number) => {
    let q = seed >>> 0;
    const r = () => ((q = (q * 1664525 + 1013904223) >>> 0) / 0x100000000);
    const n = Math.max(3, Math.round(w / 11));
    for (let i = 0; i < n; i++) {
      const sx = x + Math.round((i * w) / n) + Math.round(r() * 3);
      const y0 = y + Math.round(r() * h * 0.25);
      const y1 = y + h - Math.round(r() * h * 0.25);
      for (let yy = y0; yy < y1; yy++) {
        for (let t = 0; t < 3; t++) {
          const xx = sx + t;
          if (xx < W && yy < H) d[yy * W + xx] = 38;
        }
      }
    }
  };
  const tick = (x: number, y: number) => {
    for (let i = 0; i < 22; i++) {
      const px = x + i;
      const py = y + (i < 8 ? i : Math.round(8 - (i - 8) * 0.6));
      for (let t = 0; t < 3; t++) if (px < W && py + t < H) d[(py + t) * W + px] = 32;
    }
  };
  for (let r = 0; r < ROWS; r++) {
    const y = top + 16 + r * 52;
    word(70, y, 200 + (r % 4) * 40, 26, 500 + (r % 5)); // item
    word(440, y, 18, 26, 900); // qty, always "1"
    word(590, y, 60, 26, 700 + (r % 5)); // price
    tick(r % 2 === 0 ? 990 : 1095, y + 4); // online / cash
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      d[i] = Math.max(0, d[i] - Math.round((x / W) * 120));
    }
  }
  return d;
}

async function asJpegDataUrl(raw: Uint8Array): Promise<string> {
  const jpeg = await sharp(Buffer.from(raw), {
    raw: { width: W, height: H, channels: 1 },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

const EMPTY = { itemSamples: [], priceSamples: [], qtySamples: [] };

test("a photographed page segments into its rows and columns", async () => {
  const url = await asJpegDataUrl(drawPage());
  const res = await readRegisterPage(url, { menu: MENU, ...EMPTY });

  assert.equal(res.grid.columnRules.length, COLS.length, "every pen rule found");
  assert.equal(res.rows.length, ROWS, `expected ${ROWS} rows, got ${res.rows.length}`);
  assert.equal(res.warning, null);
  assert.deepEqual(res.roles, ["item", "qty", "price", "time", "online", "cash"]);
});

test("the payment tick is read from ink alone, with nothing taught", async () => {
  // Ticks need no learning and get none. This is the one column that
  // works perfectly on the very first page.
  const url = await asJpegDataUrl(drawPage());
  const res = await readRegisterPage(url, { menu: MENU, ...EMPTY });
  const expected = Array.from({ length: ROWS }, (_, i) => (i % 2 === 0 ? "UPI_QR" : "CASH"));
  assert.deepEqual(res.rows.map((r) => r.payment), expected);
});

test("every item cell yields a crop and a descriptor to learn from", async () => {
  const url = await asJpegDataUrl(drawPage());
  const res = await readRegisterPage(url, { menu: MENU, ...EMPTY });
  assert.equal(res.rows.filter((r) => r.itemCrop).length, ROWS, "a crop per row");
  assert.equal(res.rows.filter((r) => r.itemSignature).length, ROWS);
  // The price descriptor is the one that makes the cold start end. If
  // it were ever dropped the matcher would face the whole menu forever.
  assert.equal(res.rows.filter((r) => r.priceSignature).length, ROWS);
  assert.ok(res.pagePng?.startsWith("data:image/png;base64,"), "a page for the overlay");
});

test("with nothing taught it proposes nothing, rather than guessing", async () => {
  const url = await asJpegDataUrl(drawPage());
  const res = await readRegisterPage(url, { menu: MENU, ...EMPTY });
  assert.equal(res.rows.filter((r) => r.writtenPrice != null).length, 0);
  assert.equal(res.rows.filter((r) => r.cafeItemId != null).length, 0);
});

test("the learning loop closes: taught from one page, it reads that page", async () => {
  // THE test. An admin confirms a page; those cells become samples; the
  // next page is read against them. Here the "next page" is the same
  // one, which is the weakest honest version of the claim — it proves
  // the descriptors, the storage round trip and the price-constrained
  // vote all line up. It does not prove generalisation to another
  // photograph, and is not written as if it did.
  const raw = drawPage();
  const url = await asJpegDataUrl(raw);
  const cold = await readRegisterPage(url, { menu: MENU, ...EMPTY });

  // Five distinct hands in the item column, five prices, cycling.
  const truth = cold.rows.map((_, i) => ({
    price: [20, 48, 50, 60, 85][i % 5],
    item: ["wb20", "lays", "maggi", "curls", "sprite85"][i % 5],
  }));

  const warm = await readRegisterPage(url, {
    menu: MENU,
    itemSamples: cold.rows.flatMap((r, i) =>
      r.itemSignature ? [{ label: truth[i].item, signature: r.itemSignature }] : [],
    ),
    priceSamples: cold.rows.flatMap((r, i) =>
      r.priceSignature ? [{ label: String(truth[i].price), signature: r.priceSignature }] : [],
    ),
    qtySamples: cold.rows.flatMap((r) =>
      r.qtySignature ? [{ label: "1", signature: r.qtySignature }] : [],
    ),
  });

  const prices = warm.rows.filter((r, i) => r.writtenPrice === truth[i].price).length;
  assert.equal(prices, ROWS, `every price re-read (${prices}/${ROWS})`);

  const items = warm.rows.filter((r, i) => r.cafeItemId === truth[i].item).length;
  assert.equal(items, ROWS, `every item re-identified (${items}/${ROWS})`);

  assert.deepEqual(warm.rows.map((r) => r.qty), Array(ROWS).fill(1));
});

test("the price narrows the item list, and ₹48 narrows it to one", async () => {
  const raw = drawPage();
  const url = await asJpegDataUrl(raw);
  const cold = await readRegisterPage(url, { menu: MENU, ...EMPTY });
  const truth = cold.rows.map((_, i) => [20, 48, 50, 60, 85][i % 5]);

  const warm = await readRegisterPage(url, {
    menu: MENU,
    itemSamples: [],
    priceSamples: cold.rows.flatMap((r, i) =>
      r.priceSignature ? [{ label: String(truth[i]), signature: r.priceSignature }] : [],
    ),
    qtySamples: [],
  });

  for (const [i, row] of warm.rows.entries()) {
    const expected = MENU.filter((m) => m.price === truth[i]).length;
    assert.equal(row.candidates.length, expected, `row ${i} at ₹${truth[i]}`);
  }
  // ₹48 is Lays Chips and nothing else, so the row is settled by the
  // price with NO item sample taught at all — which is the whole claim
  // that this menu's prices carry more information than its handwriting.
  const lays = warm.rows.filter((r) => r.writtenPrice === 48);
  assert.ok(lays.length > 0);
  for (const r of lays) assert.equal(r.cafeItemId, "lays");
});

test("a photo that is not a register comes back empty, with advice", async () => {
  const blank = new Uint8Array(W * H).fill(240);
  const res = await readRegisterPage(await asJpegDataUrl(blank), { menu: MENU, ...EMPTY });
  assert.equal(res.rows.length, 0);
  // Wording follows read.ts, which now says "separate the columns":
  // the reader can find rules and still have them in the wrong
  // places, and the advice has to cover both. What this test holds is
  // the behaviour, not the sentence — empty, explained, and the page
  // image returned so the admin can see what the reader saw.
  assert.match(res.warning ?? "", /columns/);
  assert.ok((res.warning ?? "").length > 40, "a bare error is not advice");
  // Still returns a page image: the admin has to see what it saw.
  assert.ok(res.pagePng);
});

test("a corrupt upload is reported, not thrown", async () => {
  const res = await readRegisterPage("data:image/jpeg;base64,bm90YW5pbWFnZQ==", {
    menu: MENU,
    ...EMPTY,
  });
  assert.equal(res.rows.length, 0);
  assert.match(res.warning ?? "", /could not be opened/);
});

// ── Sales history as a prior, and its one dangerous failure ─────────

const PRICED: MenuItem[] = [
  // Twenty rupees as the real menu has it: one item carries the custom
  // and two have genuinely never sold.
  { id: "wb", name: "Water Bottle", price: 20, popularity: 251 },
  { id: "tu", name: "Thums Up", price: 20, popularity: 18 },
  { id: "sp", name: "Sprite", price: 20, popularity: 7 },
  { id: "cc", name: "Coca Cola", price: 20, popularity: 6 },
  { id: "li", name: "Limca", price: 20, popularity: 0 },
  { id: "st", name: "Sting", price: 20, popularity: 0 },
  // Sixty rupees: both items are recent, and only one has been
  // recorded yet. A 100% share that means nothing.
  { id: "cu", name: "Curls", price: 60, popularity: 13 },
  { id: "na", name: "Natkhat", price: 60, popularity: 0 },
  // Fifty rupees: a real spread with no clear winner.
  { id: "pm", name: "Plain Maggi", price: 50, popularity: 19 },
  { id: "dc", name: "Diet Coke", price: 50, popularity: 11 },
  { id: "tc", name: "Thums Up Can", price: 50, popularity: 7 },
];

test("the dropdown leads with what actually sells", () => {
  const at20 = atPrice(PRICED, 20);
  assert.equal(at20[0].name, "Water Bottle");
  assert.equal(at20[at20.length - 1].popularity, 0);
  // Alphabetically "Coca Cola" would lead and the answer to the single
  // commonest row in the book would be fourth.
  assert.notEqual(at20[0].name, "Coca Cola");
});

test("history pre-selects only where the shop really sells a mix", () => {
  // 251 of 282 units, against rivals that are themselves selling.
  assert.equal(dominantChoice(atPrice(PRICED, 20))?.name, "Water Bottle");
  // No winner: 19 of 37 is not close to enough.
  assert.equal(dominantChoice(atPrice(PRICED, 50)), null);
});

test("a rival on zero units is the weakest evidence, not the strongest", () => {
  // THE trap, and the reason this rule exists. Curls holds a 100%
  // share at 60 rupees — Natkhat has never been recorded — and the
  // real page's 60 rupee row was a Natkhat. A field of rivals all on
  // zero cannot distinguish "nobody buys it" from "it was added to the
  // menu last month", so it must refuse rather than lead the admin
  // into confirming a plausible wrong answer.
  const at60 = atPrice(PRICED, 60);
  assert.equal(at60[0].name, "Curls", "it may still lead the list");
  assert.equal(dominantChoice(at60), null, "but it must not be pre-selected");

  // Give Natkhat any history at all and the comparison becomes real.
  const withHistory = at60.map((m) => (m.id === "na" ? { ...m, popularity: 2 } : m));
  assert.equal(dominantChoice(withHistory)?.name, "Curls");
});

test("one item at a price still settles the row on its own", () => {
  const single: MenuItem[] = [{ id: "x", name: "Lays Chips", price: 48, popularity: 0 }];
  // No history needed: there is nothing else it could be.
  assert.equal(dominantChoice(single)?.name, "Lays Chips");
});

test("a thin history decides nothing", () => {
  // Two sales total is not a pattern, however lopsided.
  const thin: MenuItem[] = [
    { id: "a", name: "A", price: 30, popularity: 2 },
    { id: "b", name: "B", price: 30, popularity: 1 },
  ];
  assert.equal(dominantChoice(thin), null);
});
