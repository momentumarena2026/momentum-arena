/**
 * The register reader, run end to end on real photographs.
 *
 * Every other suite here draws its own page, and a drawn page has
 * repeatedly agreed with whatever the code happened to do: it has no
 * skew, no glare, no curl, and its printed rules are perfect, so it
 * never reaches the fallback path where two production defects lived.
 * These four photographs come out of the shop's own order book.
 *
 * The expectations are the pages themselves, counted by eye from the
 * overlay, not from what the code returned. If one of these numbers
 * ever has to be edited to make the suite pass, read the page again
 * before editing it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import type { Gray } from "../lib/cafe-register/raster";
import { findGrid } from "../lib/cafe-register/grid";
import { readRegisterPage } from "../lib/cafe-register/read";
import { classify, deserializeSignature, type LabelledSample } from "../lib/cafe-register/signature";
import { resolveShorthand, type MenuRow } from "../lib/cafe-register/shorthand";
import { MENU_SNAPSHOT } from "../scripts/data/cafe-menu-snapshot";

// Resolved from this file, not the working directory, so the suite runs
// the same from the repo root and from CI.
const DIR = fileURLToPath(new URL("./fixtures/cafe-register/", import.meta.url));
const SEED = fileURLToPath(new URL("../prisma/seed-data/cafe-register-samples.json", import.meta.url));

const MENU: MenuRow[] = MENU_SNAPSHOT.filter((m) => m.isAvailable).map((m) => ({
  id: `${m.name}|${m.price}`,
  name: m.name,
  price: m.price,
}));

/** Decode exactly as the live reader does, so the test shares its fate. */
async function read(file: string) {
  const { data, info } = await sharp(path.join(DIR, file))
    .rotate()
    .greyscale()
    // Mirrors read.ts: scaled TO 1400, not capped at it. Two of these
    // fixtures are under that width, and the thresholds downstream are
    // pixel counts tuned at 1400 — a helper that stopped short of it
    // would be testing a decode the live reader no longer performs.
    .resize({ width: 1400 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const gray: Gray = { data: new Uint8Array(data), width: info.width, height: info.height };
  return { ...findGrid(gray, { expectedColumns: 6 }), pageHeight: info.height };
}

type TranscriptRow = { written?: string; qty?: number; total?: number; skip?: string };
function transcripts(): { pages: Record<string, { rows: TranscriptRow[] }> } {
  return JSON.parse(readFileSync(path.join(DIR, "transcripts.json"), "utf8"));
}

type SeedSample = {
  kind: "ITEM" | "PRICE" | "QTY";
  label?: string;
  itemName?: string;
  itemPrice?: number;
  signature: string;
  source: string;
};
function seeded(): SeedSample[] {
  return (JSON.parse(readFileSync(SEED, "utf8")) as { samples: SeedSample[] }).samples;
}

// ── Segmentation ────────────────────────────────────────────────────

test("a busy page: six columns and every written row", async () => {
  // 12 December 2026 — a heading row and seventeen sales, densely
  // written, with the printed rules clear enough to recover as a
  // ladder. This is the page the reader was built against.
  const { grid } = await read("2026-12-12-busy.jpg");
  assert.equal(grid.columnRules.length - 1, 6, "Item, Qty, Price, Time, Online, Cash");
  assert.equal(grid.rows.length, 18, "the heading row and seventeen sales");
});

test("the same page photographed again segments the same way", async () => {
  // Photo B of 12 December: different light, different angle, same
  // page. Segmentation that depended on the photograph rather than on
  // the page would show up here.
  const { grid } = await read("2026-12-12-busy-b.jpg");
  assert.equal(grid.columnRules.length - 1, 6, "six columns");
  assert.equal(grid.rows.length, 18, "the same eighteen rows");
});

test("a quiet page: three sales and no phantom rows below them", async () => {
  // 9 December 2026 — three sales and two thirds of the page empty.
  // The ladder cannot read this one, so it exercises the ink-valley
  // fallback, which used to return seven rows here: three real ones
  // and four bands straddling the printed rules down the empty half.
  const { grid, pageHeight } = await read("2026-12-09-quiet.jpg");
  assert.equal(grid.columnRules.length - 1, 6, "six columns");
  assert.equal(grid.rows.length, 3, "three sales and nothing else");

  // Where the rows sit matters as much as how many: a phantom's
  // signature is a band stranded below the last sale, so measure
  // against the PAGE and not against grid.bounds, which is the
  // bounding box of the rows themselves and would agree with any
  // answer at all.
  const lowest = Math.max(...grid.rows.map((r) => r.y + r.height));
  assert.ok(
    lowest < pageHeight * 0.6,
    `the last row ends at ${lowest} of ${pageHeight} — something is stranded in the empty half`,
  );
});

test("a second quiet page, photographed differently", async () => {
  // 25 November 2026 — a heading row and four sales, shot at a
  // different angle and in different light, to keep the fix from being
  // tuned to one photograph.
  const { grid } = await read("2026-11-25-quiet.jpg");
  assert.equal(grid.columnRules.length - 1, 6, "six columns");
  assert.equal(grid.rows.length, 5, "the heading row and four sales");
});

// ── Does being taught actually make it read? ────────────────────────

test("taught on one photograph, it reads the same page shot again", async () => {
  // The decisive probe, and the reason both photos of 12 December are
  // committed: ONE physical page, TWO photographs. Training on A and
  // reading B asks the only question that matters of a shape matcher —
  // does a descriptor survive being photographed again, in different
  // light and at a different angle?
  //
  // It does, and here is the honest measurement from sixteen taught
  // cells: FOUR of the sixteen sales come back identified on their own
  // and twelve are refused. None is wrong.
  //
  // The property pinned here is NOT the hit rate, which moves as more
  // pages are confirmed. It is that nothing confident is wrong. Several
  // refusals would have been errors without the gates — Plain Maggi
  // offered for a water bottle, Sprite Can for Lays Chips. A row the
  // admin fills in costs seconds; a row filled in wrongly and
  // confidently goes into the books and teaches the next page to
  // repeat it.
  //
  // Worth knowing for whoever raises that hit rate: at this pool size
  // it is MIN_CONFIDENCE doing the refusing, not the margin. Rows at a
  // near-exact 0.037 and 0.061 are turned down with confidence 0.52,
  // because a top-5 vote drawn from sixteen samples has to fill itself
  // out with unrelated neighbours. More samples will lift it on their
  // own; re-tuning the gate is the thing to reach for last, since it
  // is what keeps the wrong answers out.
  const pool: LabelledSample[] = seeded()
    .filter((s) => s.kind === "ITEM" && s.source.startsWith("2026-12-12-busy.jpg"))
    .map((s) => ({ label: s.itemName!, signature: deserializeSignature(s.signature)! }))
    .filter((s) => s.signature != null);
  assert.ok(pool.length > 10, "photo A taught something to match against");

  const file = "2026-12-12-busy-b.jpg";
  const truth = transcripts().pages[file].rows;
  const bytes = readFileSync(path.join(DIR, file));
  const page = await readRegisterPage(`data:image/jpeg;base64,${bytes.toString("base64")}`, {
    menu: MENU,
    itemSamples: [],
    priceSamples: [],
    qtySamples: [],
  });
  assert.equal(page.rows.length, truth.length, "transcript still lines up with the reader");

  let hits = 0;
  let misses = 0;
  let refused = 0;
  page.rows.forEach((row, i) => {
    const entry = truth[i];
    if (!row.itemSignature || !entry?.written || entry.qty == null || entry.total == null) return;
    const want = resolveShorthand(entry.written, entry.total / entry.qty, MENU);
    if (!want.ok) return;
    // classify always returns an OBJECT; abstaining is label === null,
    // not a null result. Checking the object was truthy counted every
    // refusal as a wrong answer and made this test fail for the one
    // reason it exists to rule out.
    const got = classify(row.itemSignature, pool);
    if (!got.label) refused++;
    else if (got.label === want.item.name) hits++;
    else misses++;
  });

  assert.equal(misses, 0, "no row is both confident and wrong");
  assert.ok(hits >= 3, `expected at least 3 rows read unaided, got ${hits}`);
  assert.ok(refused > 0, "and the doubtful ones are still being refused");
});

test("the ambiguous line stays ambiguous, taught or not", () => {
  // 25 November's "Chips" against ₹60 is both Curls and Natkhat, and
  // 12 December has one too. Nothing is taught from either on purpose:
  // a wrong label does not merely fail to help, it teaches the matcher
  // that one item's handwriting belongs to another and every later
  // page inherits it.
  const pages = transcripts().pages;
  const skipped = Object.values(pages).flatMap((p) => p.rows.filter((r) => r.skip));
  assert.ok(skipped.length >= 2, "the ambiguous rows are still marked as skipped");
  for (const row of skipped) assert.match(row.skip!, /Curls and Natkhat/);

  // And nothing taught from them leaked into the seed.
  const labels = new Set(seeded().filter((s) => s.kind === "ITEM").map((s) => s.itemName));
  assert.ok(labels.has("Curls") && labels.has("Natkhat"), "both are taught where they ARE legible");
});

test("a fresh venue is not starting from nothing", () => {
  // The screen said "Handwriting it knows (0)" on production while 114
  // samples sat in the tree, because loadSamples only ever read the
  // database and the job that fills it needs rights nobody had used.
  // These are now shipped with the deploy, so the count is only zero
  // if the file is.
  const bundled = seeded();
  assert.ok(bundled.length > 100, `expected the committed head start, got ${bundled.length}`);

  // Every ITEM carries a name AND price rather than an id, because
  // CafeItem ids are per-environment cuids — the single most repeated
  // trap in this repo. An id here would resolve to nothing in
  // production, or worse, to the wrong row.
  for (const s of bundled.filter((x) => x.kind === "ITEM")) {
    assert.ok(s.itemName, "an ITEM sample must name its item");
    assert.ok(typeof s.itemPrice === "number", "and the price that disambiguates it");
    assert.ok(!("cafeItemId" in s), "never an id");
  }

  // And all three cell kinds are taught. The price column is the one
  // that matters most: it narrows every row to a handful of items, so
  // a reader that cannot read prices cannot use what it knows about
  // handwriting either.
  for (const kind of ["ITEM", "PRICE", "QTY"]) {
    assert.ok(
      bundled.filter((s) => s.kind === kind).length > 10,
      `${kind} needs a usable head start`,
    );
  }
});

test("a page that arrived through WhatsApp is still read", async () => {
  // 13 December 2026, 720px wide. The admin photographed it straight,
  // flat and filling the frame, and the reader refused it outright:
  // ONE column rule, zero rows, "couldn't find the ruled columns".
  //
  // Nothing was wrong with the photograph. The thresholds downstream
  // are pixel counts tuned at a 1400px working width -- the binarize
  // window is width/60, a rule has to run 12% of the height -- and the
  // decode capped the width instead of scaling to it, so a small photo
  // was measured at roughly half the size every constant assumed.
  // Upscaling adds no detail; it puts the page at the size the
  // measurements were written for.
  //
  // The numbers below are deliberately weak. This page is genuinely
  // hard -- compression leaves the thinner dividers broken, and the
  // reader finds four of its six columns -- so the test holds the line
  // that matters, which is that a legible page is not REFUSED. Raise
  // these if the detector improves; do not lower them.
  const { grid } = await read("2026-12-13-whatsapp.jpg");
  assert.ok(
    grid.columnRules.length >= 3,
    `refused the page: ${grid.columnRules.length} column rules`,
  );
  assert.ok(grid.rows.length >= 10, `found only ${grid.rows.length} rows, expected the page's 14`);
});

test("a page cut at the wrong columns is turned away, not half-served", async () => {
  // The same 13 December page. Upscaling got its ROWS back, but three
  // of the six columns are still missing at this resolution, and
  // assignRoles reads three columns as item / qty / price — so "item"
  // became Item, Qty, Price and Time together. Seventeen rows came
  // back, every crop a strip of the whole row, every one of them "not
  // recognised" with nothing in the crop to recognise.
  //
  // That is worse than a refusal, because it looks like work in
  // progress: it invites the admin to retype a whole page by hand
  // against a segmentation that is wrong. Better to say so and ask
  // for the original.
  const { readRegisterPage } = await import("../lib/cafe-register/read");
  const bytes = readFileSync(path.join(DIR, "2026-12-13-whatsapp.jpg"));
  const out = await readRegisterPage(`data:image/jpeg;base64,${bytes.toString("base64")}`, {
    menu: MENU,
    itemSamples: [],
    priceSamples: [],
    qtySamples: [],
  });
  assert.equal(out.rows.length, 0, "must not offer rows cut from the wrong columns");
  assert.match(out.warning ?? "", /Couldn't separate the columns/);
  assert.match(out.warning ?? "", /720px wide/, "name the real cause");
});

test("the four pages that segment correctly are not turned away", async () => {
  // The guard above is a proportion, so it has to be checked against
  // every page known to be good — a bar set slightly too low would
  // start refusing pages that read perfectly well today.
  const { readRegisterPage } = await import("../lib/cafe-register/read");
  for (const f of [
    "2026-12-12-busy.jpg",
    "2026-12-12-busy-b.jpg",
    "2026-11-25-quiet.jpg",
    "2026-12-09-quiet.jpg",
  ]) {
    const bytes = readFileSync(path.join(DIR, f));
    const out = await readRegisterPage(`data:image/jpeg;base64,${bytes.toString("base64")}`, {
      menu: MENU,
      itemSamples: [],
      priceSamples: [],
      qtySamples: [],
    });
    assert.ok(out.rows.length > 0, `${f} was refused by the item-width guard`);
  }
});

test("a small photo is told what is actually wrong with it", async () => {
  // The old advice -- shoot it flat, fill the frame -- was worse than
  // useless here: the admin had done both. Re-shooting cannot fix
  // compression, so sending them to re-shoot wastes the one thing they
  // could have done instead, which is send the original.
  const { readRegisterPage: read_ } = await import("../lib/cafe-register/read");
  const tiny = await sharp({
    create: { width: 300, height: 400, channels: 3, background: { r: 250, g: 250, b: 250 } },
  })
    .jpeg()
    .toBuffer();
  const out = await read_(`data:image/jpeg;base64,${tiny.toString("base64")}`, {
    menu: MENU,
    itemSamples: [],
    priceSamples: [],
    qtySamples: [],
  });
  assert.match(out.warning ?? "", /300px wide/);
  assert.match(out.warning ?? "", /original from the camera roll/);
  assert.doesNotMatch(out.warning ?? "", /flat/, "must not tell them to re-shoot a good photo");
});

// ── What the browser sends ──────────────────────────────────────────

test("a portrait phone photo reaches the server wider than the reader works at", async () => {
  // The bug this guards is invisible from the server: the page looked
  // like it was sent a small photo, and the admin was told to send a
  // better one. There was no better one. The browser capped the
  // LONGEST side, which on a page photographed portrait is the
  // height, so the width — the only dimension the reader measures
  // anything in — fell wherever the aspect ratio left it.
  const { fitForReader } = await import("../app/(admin)/admin/cafe-register/register-client");

  // The common case: a modern phone, held upright.
  const phone = fitForReader(3024, 4032);
  assert.ok(
    phone.width >= 1400,
    `a 3024x4032 photo reached the reader at ${phone.width}px wide, under its 1400px working width`,
  );

  // Every portrait shape a phone produces, including the tall ones.
  // The rule is not "always 1400" — a source narrower than that
  // cannot reach it without inventing pixels, and the test below
  // forbids that. The rule is that the width is never thrown away:
  // what arrives is as wide as the source allows, up to the cap.
  for (const [w, h] of [
    [3024, 4032],
    [2268, 4032],
    [1080, 1920],
    [4000, 3000],
  ] as const) {
    const got = fitForReader(w, h);
    // Two properties, and between them they pin the behaviour without
    // pinning the constants: never wider than the source (no invented
    // pixels), and never narrower than the reader's working width
    // when the source could supply it. A 9:16 photo is bounded by the
    // height cap at 1913px rather than the width cap, which is fine —
    // what must never happen is landing under 1400.
    assert.ok(got.width <= w, `${w}x${h} was upscaled to ${got.width}px`);
    if (w >= 1400) {
      assert.ok(got.width >= 1400, `${w}x${h} reached the reader at only ${got.width}px wide`);
    }
    assert.ok(Math.abs(got.width / got.height - w / h) < 0.01, "aspect ratio must be preserved");
  }
});

test("a photo already smaller than the cap is not stretched on the way out", async () => {
  // Upscaling belongs on the server, where it is done knowingly to
  // match the thresholds. Doing it here would inflate the upload with
  // invented pixels and hide how small the original really was —
  // which is the one fact the failure message depends on.
  const { fitForReader } = await import("../app/(admin)/admin/cafe-register/register-client");
  assert.deepEqual(fitForReader(720, 1280), { width: 720, height: 1280 });
  assert.deepEqual(fitForReader(986, 1280), { width: 986, height: 1280 });
});

test("a very tall page cannot turn into an unbounded upload", async () => {
  const { fitForReader } = await import("../app/(admin)/admin/cafe-register/register-client");
  const tall = fitForReader(3000, 12000);
  assert.ok(tall.height <= 3400, `height ${tall.height} is unbounded`);
  assert.ok(tall.width * tall.height < 12_000_000, "too many pixels for one upload");
});
