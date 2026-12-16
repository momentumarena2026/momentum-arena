/**
 * The register reader, run end to end on real photographs.
 *
 * Every other suite here draws its own page, and a drawn page has
 * repeatedly agreed with whatever the code happened to do: it has no
 * skew, no glare, no curl, and its printed rules are perfect, so it
 * never reaches the fallback path where two production defects lived.
 * These three photographs come out of the shop's own order book and
 * between them cover both paths the reader can take.
 *
 * The expectations are the pages themselves, counted by eye from the
 * overlay, not from what the code returned. If one of these numbers
 * ever has to be edited to make the suite pass, read the page again
 * before editing it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import type { Gray } from "../lib/cafe-register/raster";
import { findGrid } from "../lib/cafe-register/grid";

// Resolved from this file, not the working directory, so the suite runs
// the same from the repo root and from CI.
const DIR = fileURLToPath(new URL("./fixtures/cafe-register/", import.meta.url));

/** Decode exactly as the live reader does, so the test shares its fate. */
async function read(file: string) {
  const { data, info } = await sharp(path.join(DIR, file))
    .rotate()
    .greyscale()
    .resize({ width: 1400, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const gray: Gray = { data: new Uint8Array(data), width: info.width, height: info.height };
  return { ...findGrid(gray, { expectedColumns: 6 }), pageHeight: info.height };
}

test("a busy page: six columns and every written row", async () => {
  // 12 December 2026 — a heading row and seventeen sales, densely
  // written, with the printed rules clear enough to recover as a
  // ladder. This is the page the reader was built against.
  const { grid } = await read("2026-12-12-busy.jpg");
  assert.equal(grid.columnRules.length - 1, 6, "Item, Qty, Price, Time, Online, Cash");
  assert.equal(grid.rows.length, 18, "the heading row and seventeen sales");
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
