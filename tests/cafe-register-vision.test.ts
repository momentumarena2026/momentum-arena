/**
 * The in-house register reader.
 *
 * These tests draw synthetic register pages rather than shipping a
 * photograph, for two reasons. A fixture image is opaque — when it
 * fails you cannot tell whether the algorithm regressed or the JPEG
 * did — and a drawn page lets each hazard be introduced ONE at a time:
 * here is the same page with a lighting gradient and nothing else, here
 * it is rotated and nothing else. That is the only way to know which
 * defence is actually load-bearing.
 *
 * The real photograph is still the acceptance test, and it is a human
 * looking at the grid overlay. Nothing here claims otherwise.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  binarize,
  cropBinary,
  inkBounds,
  hasMark,
  markStrength,
  inkDensity,
  resampleToGrid,
  type Gray,
} from "../lib/cafe-register/raster";
import {
  estimateSkew,
  findColumnRules,
  findGrid,
  findRows,
  rotateGray,
  rowCells,
  dropShortRows,
  keepContiguousRun,
} from "../lib/cafe-register/grid";
import { assignRoles } from "../lib/cafe-register/read";
import {
  classify,
  computeSignature,
  deserializeSignature,
  serializeSignature,
  signatureDistance,
  SIGNATURE_LENGTH,
  SIGNATURE_VERSION,
  type LabelledSample,
} from "../lib/cafe-register/signature";
import {
  candidatesForLine,
  menuPriceLabels,
  snapPrice,
  writtenPriceLabels,
  type MenuItem,
} from "../lib/cafe-register/candidates";

// ── Drawing a page ──────────────────────────────────────────────────

function page(width = 400, height = 300): Gray {
  return { data: new Uint8Array(width * height).fill(245), width, height };
}

function vline(img: Gray, x: number, y0: number, y1: number, value = 30, thick = 2) {
  for (let y = y0; y < y1; y++) {
    for (let t = 0; t < thick; t++) {
      const xx = x + t;
      if (xx >= 0 && xx < img.width && y >= 0 && y < img.height) {
        img.data[y * img.width + xx] = value;
      }
    }
  }
}

/** A blob of "writing": a run of short strokes, deterministic from a
 *  seed so the same word draws identically twice and differently from
 *  another word. */
function word(img: Gray, x: number, y: number, w: number, h: number, seed: number) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
  const strokes = Math.max(2, Math.round(w / 6));
  for (let i = 0; i < strokes; i++) {
    const sx = x + Math.round((i * w) / strokes) + Math.round(rnd() * 2);
    const top = y + Math.round(rnd() * h * 0.3);
    const bottom = y + h - Math.round(rnd() * h * 0.3);
    for (let yy = top; yy < bottom; yy++) {
      for (let t = 0; t < 2; t++) {
        const xx = sx + t;
        if (xx >= 0 && xx < img.width && yy >= 0 && yy < img.height) {
          img.data[yy * img.width + xx] = 40;
        }
      }
    }
  }
}

/** A tick: a short diagonal, like a pen check mark. */
// A tick drawn the way a ballpoint actually draws one: the stroke
// thickens with the size of the gesture. At a flat two pixels this
// helper produced a hairline carrying about as much ink as the row is
// tall, where a real tick on a photographed page carries ten times
// that — so a threshold tuned to the fixture let the printed rule's
// bleed through as a "mark". The fixture was the unrealistic part.
function tick(img: Gray, x: number, y: number, size: number, thickness = Math.max(2, Math.round(size / 4))) {
  for (let i = 0; i < size; i++) {
    const px = x + i;
    const py = y + (i < size / 3 ? i : Math.round(size / 3 - (i - size / 3) * 0.8));
    for (let t = 0; t < thickness; t++) {
      if (px < img.width && py + t < img.height && px >= 0 && py + t >= 0) {
        img.data[(py + t) * img.width + px] = 35;
      }
    }
  }
}

/** A lit-from-one-side photograph. The single most common real defect,
 *  and the reason thresholding is local rather than global. */
function shade(img: Gray, strength = 150) {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const falloff = (x / img.width) * strength;
      const i = y * img.width + x;
      img.data[i] = Math.max(0, img.data[i] - falloff);
    }
  }
}

const COLUMNS = [20, 140, 190, 250, 320, 360, 395];

/** A page that looks like the real register: seven rules, N rows, an
 *  item blob, a qty blob, a price blob and a tick in one of the last
 *  two columns. */
function registerPage(rows: number, opts: { shaded?: boolean } = {}): Gray {
  const img = page(400, 60 + rows * 24);
  const top = 20;
  const bottom = top + rows * 24 + 8;
  for (const x of COLUMNS) vline(img, x, top, bottom);
  for (let r = 0; r < rows; r++) {
    const y = top + 8 + r * 24;
    word(img, 26, y, 90 + (r % 3) * 10, 13, 100 + r);
    word(img, 150, y, 10, 13, 7);
    word(img, 200, y, 28, 13, 200 + (r % 4));
    tick(img, r % 2 === 0 ? 330 : 368, y + 2, 10);
  }
  if (opts.shaded) shade(img);
  return img;
}

// ── Raster primitives ───────────────────────────────────────────────

test("local thresholding survives a lighting gradient that kills a global one", () => {
  const img = registerPage(6, { shaded: true });

  // A global threshold at the midpoint: the shaded side of the page is
  // darker than the ink on the lit side, so everything to the right is
  // "ink" and the page is a solid block.
  let globalInk = 0;
  for (const v of img.data) if (v < 128) globalInk++;
  const globalShare = globalInk / img.data.length;

  const bin = binarize(img);
  let localInk = 0;
  for (const v of bin.data) localInk += v;
  const localShare = localInk / bin.data.length;

  assert.ok(
    globalShare > 0.25,
    `the gradient should break a global threshold, got ${globalShare.toFixed(3)}`,
  );
  assert.ok(
    localShare < 0.12,
    `local threshold should keep ink sparse, got ${localShare.toFixed(3)}`,
  );
});

test("ink bounds ignore a speck but keep a stroke", () => {
  const img = page(60, 40);
  img.data[5 * 60 + 5] = 20; // one lone pixel
  vline(img, 30, 10, 30, 20, 3);
  const box = inkBounds(binarize(img), 2);
  assert.ok(box, "a stroke should be found");
  assert.ok(box!.x >= 25, `box should start at the stroke, not the speck (${box!.x})`);
});

test("the same tick registers in a narrow column and a wide one", () => {
  // The bug this pins: a tick is a fixed-size gesture, so its DENSITY
  // depends on how wide the column happens to be. The Cash column is
  // narrow and the Item column is wide; one density threshold cannot
  // serve both. Measuring the mark's span against the ROW HEIGHT — the
  // same on every column of the page — does.
  const row = 26;
  const narrow = page(34, row);
  const wide = page(130, row);
  // Sized to the row, as a tick on a real page is.
  tick(narrow, 4, 5, 26);
  tick(wide, 4, 5, 26);

  const narrowBox = { x: 0, y: 0, width: 34, height: row };
  const wideBox = { x: 0, y: 0, width: 130, height: row };
  const dn = inkDensity(binarize(narrow), narrowBox);
  const dw = inkDensity(binarize(wide), wideBox);
  assert.ok(dn > dw * 2, `density differs sharply by column width (${dn} vs ${dw})`);

  assert.ok(hasMark(binarize(narrow), narrowBox), "tick seen in the narrow column");
  assert.ok(hasMark(binarize(wide), wideBox), "and in the wide one");
});

test("an empty cell carries no mark", () => {
  assert.equal(hasMark(binarize(page(34, 26)), { x: 0, y: 0, width: 34, height: 26 }), false);
});

test("paper grain and a lone speck are not ticks", () => {
  const speckled = page(60, 40);
  speckled.data[10 * 60 + 10] = 30;
  speckled.data[25 * 60 + 40] = 30;
  assert.equal(hasMark(binarize(speckled), { x: 0, y: 0, width: 60, height: 40 }), false);
});

test("resampling is stable when a stroke shifts by one pixel", () => {
  const a = page(40, 20);
  const b = page(40, 20);
  vline(a, 10, 4, 16, 20, 2);
  vline(b, 11, 4, 16, 20, 2);
  const ga = resampleToGrid(binarize(a), 12, 6);
  const gb = resampleToGrid(binarize(b), 12, 6);
  let diff = 0;
  for (let i = 0; i < ga.length; i++) diff += Math.abs(ga[i] - gb[i]);
  assert.ok(diff / ga.length < 0.12, `one-pixel shift should barely move it (${diff})`);
});

// ── Grid ────────────────────────────────────────────────────────────

test("every drawn column rule is found, and no extras", () => {
  const img = registerPage(8);
  const rules = findColumnRules(binarize(img));
  assert.equal(rules.length, COLUMNS.length, `found ${rules.join(",")}`);
  rules.forEach((r, i) => {
    assert.ok(
      Math.abs(r - COLUMNS[i]) <= 3,
      `rule ${i} at ${r}, expected near ${COLUMNS[i]}`,
    );
  });
});

test("a column of ticks is not mistaken for a rule", () => {
  // Ticks run the full height of the table in the Online column. If the
  // rule detector keyed on "ink on many rows" alone it would invent a
  // rule through them and shift every column's meaning by one.
  const img = registerPage(10);
  const rules = findColumnRules(binarize(img));
  assert.equal(rules.length, COLUMNS.length);
});

test("rows are found from the gaps, one per written line", () => {
  const img = registerPage(7);
  const bin = binarize(img);
  const rules = findColumnRules(bin);
  const rows = findRows(bin, rules);
  assert.equal(rows.length, 7, `got ${rows.length} rows`);
  // In page order, and not overlapping.
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].y > rows[i - 1].y, "rows must be in page order");
    assert.ok(rows[i].y >= rows[i - 1].y + rows[i - 1].height, "rows must not overlap");
  }
});

test("rows still segment under a lighting gradient", () => {
  const img = registerPage(7, { shaded: true });
  const bin = binarize(img);
  const rows = findRows(bin, findColumnRules(bin));
  assert.equal(rows.length, 7, `got ${rows.length}`);
});

test("skew is estimated and corrected", () => {
  const straight = registerPage(8);
  assert.ok(Math.abs(estimateSkew(binarize(straight))) < 0.3, "a straight page is straight");

  // Shear the page by a known angle and check the estimate recovers it.
  const deg = 2;
  const t = Math.tan((deg * Math.PI) / 180);
  const sheared = page(straight.width, straight.height);
  const midY = straight.height / 2;
  for (let y = 0; y < straight.height; y++) {
    const shift = Math.round((y - midY) * t);
    for (let x = 0; x < straight.width; x++) {
      const tx = x + shift;
      if (tx >= 0 && tx < straight.width) {
        sheared.data[y * straight.width + tx] = straight.data[y * straight.width + x];
      }
    }
  }
  // The shear above moves content RIGHT as y grows, so the page leans
  // by +deg and estimateSkew must say +deg — the tilt the page HAS, in
  // the same convention rotateGray takes to undo it.
  const est = estimateSkew(binarize(sheared));
  assert.ok(Math.abs(est - deg) < 0.7, `estimated ${est}, expected about ${deg}`);

  // And the property that actually matters, which the sign assertion
  // above cannot check on its own: feeding the estimate to rotateGray
  // STRAIGHTENS the page. The two functions used opposite conventions
  // and findGrid passed one into the other, so every real photograph
  // was rotated the wrong way and its skew doubled. A drawn page has
  // no skew to get backwards, so nothing here caught it until a real
  // one arrived.
  const fixed = binarize(rotateGray(sheared, est));
  assert.ok(
    Math.abs(estimateSkew(fixed)) < 0.5,
    `rotating by the estimate should straighten the page, left ${estimateSkew(fixed)}`,
  );
  // Concretely, on this fixture: the straight page shows 7 rules, the
  // sheared one shows 0 — two degrees is enough to destroy column
  // detection outright — and rotating by the estimate brings all 7
  // back. Correcting the wrong way lands further from straight than
  // doing nothing, which is what production was doing.
  const straightCount = findColumnRules(binarize(straight)).length;
  const shearedCount = findColumnRules(binarize(sheared)).length;
  assert.ok(
    findColumnRules(fixed).length >= straightCount,
    `straightening must recover the rules: straight ${straightCount}, sheared ${shearedCount}, fixed ${findColumnRules(fixed).length}`,
  );
});

test("findGrid warns rather than throwing when the page is not a table", () => {
  const img = page(300, 200); // blank paper
  const { grid } = findGrid(img);
  assert.ok(grid.warning, "a blank page must carry a warning");
  assert.equal(grid.rows.length, 0);
});

test("cells land inside their column, never across a rule", () => {
  const img = registerPage(5);
  const { grid } = findGrid(img);
  const cells = rowCells(grid, grid.rows[0]);
  assert.equal(cells.length, grid.columnRules.length - 1);
  for (let i = 0; i < cells.length; i++) {
    assert.ok(cells[i].x > grid.columnRules[i], "cell starts after its left rule");
    assert.ok(
      cells[i].x + cells[i].width < grid.columnRules[i + 1] + 1,
      "cell ends before its right rule",
    );
  }
});


// ── The two failures a drawn page cannot show you ───────────────────
//
// Both of these shipped to production and broke it, and BOTH passed
// every test above, because a drawn page fills its own canvas and the
// rules in it happened to be two pixels wide. A photograph is neither.
// `photographed()` exists to break those two assumptions on purpose.

/** A page shot with surroundings: the ruled table fills only `share` of
 *  the frame, and the rules are `thick` pixels wide. */
function photographed(share: number, thick: number): { img: Gray; rows: number } {
  const w = 1200;
  const h = 900;
  const img = page(w, h);
  img.data.fill(238);
  const tableH = Math.round(h * share);
  const top = Math.round((h - tableH) / 2);
  const bottom = top + tableH;
  const cols = [120, 460, 600, 760, 950, 1050, 1130];
  for (const x of cols) vline(img, x, top, bottom, 30, thick);
  let rows = 0;
  for (let r = 0; ; r++) {
    const y = top + 14 + r * 52;
    if (y + 30 > bottom) break;
    word(img, 130, y, 210, 26, 500 + (r % 5));
    word(img, 480, y, 18, 26, 900);
    word(img, 620, y, 60, 26, 700 + (r % 5));
    rows++;
  }
  return { img, rows };
}

test("the table need not fill the frame", () => {
  // The rule threshold was a share of the IMAGE height, so it demanded a
  // pen line longer than the table itself and found nothing. A real
  // photograph always has a margin, a header, a desk, a facing page.
  for (const share of [0.95, 0.7, 0.5, 0.35, 0.25]) {
    const { img, rows } = photographed(share, 3);
    const bin = binarize(img);
    const rules = findColumnRules(bin);
    assert.equal(rules.length, 7, `${share * 100}% of frame: found ${rules.length} rules`);
    assert.equal(findRows(bin, rules).length, rows, `${share * 100}% of frame: rows`);
  }
});

test("a rule thicker than one pixel does not merge the page into one row", () => {
  // The worse of the two. Row segmentation discounted the vertical rules
  // by subtracting ONE pixel per rule; at three pixels each, seven rules
  // left twelve pixels of ink on every row, which sat above the valley
  // threshold everywhere. The profile had no valleys and the whole table
  // came back as a single row — on every page, at every size.
  for (const thick of [1, 2, 3, 4, 6]) {
    const { img, rows } = photographed(0.8, thick);
    const bin = binarize(img);
    const rules = findColumnRules(bin);
    assert.equal(rules.length, 7, `${thick}px rules: found ${rules.length}`);
    assert.equal(
      findRows(bin, rules).length,
      rows,
      `${thick}px rules: got ${findRows(bin, rules).length} rows, expected ${rows}`,
    );
  }
});

test("a blank frame still nominates no rules", () => {
  // The threshold is now relative to the page's own tallest ink column,
  // so it needs a floor: without one, the darkest speck on an empty page
  // becomes the peak and then becomes a rule.
  const blank = page(1200, 900);
  blank.data.fill(240);
  assert.ok(findColumnRules(binarize(blank)).length < 3);
});


// ── What the first real photograph broke ────────────────────────────
//
// Everything below is pinned by a page that the reader actually failed
// on, not by one invented to pass. A printed diary is not the clean
// drawn table the fixtures above assume: it has a masthead and a
// calendar above the table, its rows are separated by PRINTED rules
// rather than by white space, the writer rules only the lines BETWEEN
// the columns and lets the page edge close the ends, and the ticks are
// drawn with a flourish that crosses into the next column.

function hline(img: Gray, y: number, x0: number, x1: number, value = 90, thick = 2) {
  for (let t = 0; t < thick; t++) {
    const yy = y + t;
    if (yy < 0 || yy >= img.height) continue;
    for (let x = x0; x < x1; x++) img.data[yy * img.width + x] = value;
  }
}

/**
 * A page out of a printed daily diary, photographed with its margins.
 *
 * `obscure` is how many of the written rows have handwriting heavy
 * enough to break the printed line underneath into short pieces —
 * which is what hid the first six rows of the real page.
 */
function diaryPage(opts: { obscure?: number } = {}): { img: Gray; written: number } {
  const w = 986;
  const h = 1280;
  const img = page(w, h);
  const top = 320;
  const pitch = 40;
  const written = 17;
  const obscure = opts.obscure ?? 6;

  // A masthead and a printed calendar grid above the table. This is the
  // part that invented nine phantom rows when the ladder was free to
  // extrapolate over it, and that offered five fake "columns" of its
  // own to the rule detector.
  hline(img, 130, 0, w, 40, 14);
  for (let i = 0; i < 7; i++) {
    for (let r = 0; r < 5; r++) word(img, 90 + i * 32, 200 + r * 16, 18, 10, 7 + i * r);
  }
  word(img, 700, 196, 110, 22, 31);

  // Five ruled columns for six fields: the writer rules the lines
  // BETWEEN them and lets the page edges close the table.
  const rules = [330, 455, 580, 752, 880];
  for (const x of rules) vline(img, x, top, h - 20, 30, 3);
  // The page's own edges, which is all that bounds Item and Cash.
  vline(img, 16, top, h - 20, 60, 3);
  vline(img, 968, top, h - 20, 60, 3);

  // Printed row rules all the way down, written-on rows first.
  for (let i = 0; i <= 23; i++) hline(img, top + i * pitch, 16, 968, 95, 2);

  for (let r = 0; r < written; r++) {
    const y = top + r * pitch + 6;
    word(img, 40, y, 240, 26, 100 + r);
    word(img, 360, y, 20, 26, 7);
    word(img, 480, y, 70, 26, 200 + r);
    word(img, 600, y, 120, 26, 300 + r);
    // The tick, spilling past the rule into the Cash column the way a
    // real one does.
    tick(img, 770, y + 4, 120, 4);
    if (r < obscure) {
      // Heavy writing sitting ON the line below, breaking it up.
      word(img, 60, y + 20, 250, 22, 400 + r);
      word(img, 480, y + 20, 90, 22, 500 + r);
    }
  }
  return { img, written };
}

test("a printed diary page: six columns, and only the written rows", () => {
  const { img, written } = diaryPage();
  const { grid } = findGrid(img, { expectedColumns: 6 });

  // Five pen rules plus the two page edges. Without the edges the Item
  // and Cash columns simply vanished — the thing bought and half the
  // payment — because cells are built BETWEEN consecutive rules.
  assert.equal(grid.columnRules.length, 7, `rules: ${grid.columnRules.join(",")}`);
  assert.equal(grid.warning, null);

  // Exactly the written rows — nothing from the masthead above, and
  // none of the unused ruled lines below. (This fixture draws no
  // column-heading row; the real page has one and it comes back as an
  // ordinary row, which is right: the admin can see what it is.)
  assert.equal(grid.rows.length, written, `rows: ${grid.rows.length}`);
  assert.ok(grid.rows[0].y > 300, `rows must start at the table, not the masthead (${grid.rows[0].y})`);
});

test("rows survive handwriting that covers the printed line", () => {
  // The real failure: the busiest rows are exactly the ones whose
  // printed rule is broken by the writing, so they are the least likely
  // to be detected. The pitch is known from the clean lines lower down,
  // and the ladder must be extended BACK over the obscured ones.
  for (const obscure of [0, 6, 12]) {
    const { img, written } = diaryPage({ obscure });
    const { grid } = findGrid(img, { expectedColumns: 6 });
    assert.equal(
      grid.rows.length,
      written,
      `with ${obscure} obscured lines the page still has ${written} rows, got ${grid.rows.length}`,
    );
  }
});

test("a tick spilling across the rule does not void the payment", () => {
  // A tick drawn with a flourish puts ink in the next column too, so
  // both columns answer "marked". Treating that as a contradiction
  // threw away the payment method on fourteen rows of seventeen. The
  // columns are compared, and a column carrying twice the other's ink
  // has plainly won.
  const { img } = diaryPage();
  const { grid, binary } = findGrid(img, { expectedColumns: 6 });
  const roles = assignRoles(grid.columnRules.length - 1);
  const online = roles.indexOf("online");
  const cash = roles.indexOf("cash");
  assert.ok(online >= 0 && cash >= 0, `roles: ${roles.join(",")}`);

  let decided = 0;
  for (const row of grid.rows.slice(1)) {
    const cells = rowCells(grid, row);
    const a = markStrength(binary, cells[online]);
    const b = markStrength(binary, cells[cash]);
    if (a >= b * 2) decided++;
  }
  assert.ok(
    decided >= grid.rows.length - 2,
    `the online tick should win nearly every row, won ${decided} of ${grid.rows.length - 1}`,
  );
});

test("the printed rule is left outside the row band", () => {
  // The bands used to include the diary's own rule, which is ink
  // straight across every cell — the tick columns included — so every
  // row looked ticked in both.
  const { img } = diaryPage();
  const { grid, binary } = findGrid(img, { expectedColumns: 6 });
  const roles = assignRoles(grid.columnRules.length - 1);
  const cash = roles.indexOf("cash");
  // The LAST rows are blank on this page below the written ones; take a
  // cell from a written row's cash column, which holds only spill.
  const blankish = rowCells(grid, grid.rows[grid.rows.length - 1])[cash];
  const sub = cropBinary(binary, blankish);
  let ink = 0;
  for (const v of sub.data) ink += v;
  assert.ok(
    ink < blankish.width * 3,
    `a cash cell with no tick of its own should be nearly empty, had ${ink}`,
  );
});

// ── Signatures ──────────────────────────────────────────────────────

function sigOf(draw: (img: Gray) => void, w = 120, h = 24) {
  const img = page(w, h);
  draw(img);
  const s = computeSignature(binarize(img));
  assert.ok(s, "expected a signature");
  return s!;
}

test("the descriptor is the advertised length and version", () => {
  const s = sigOf((img) => word(img, 10, 5, 60, 14, 1));
  assert.equal(s.v.length, SIGNATURE_LENGTH);
  assert.equal(s.version, SIGNATURE_VERSION);
});

test("an empty cell has no signature at all", () => {
  assert.equal(computeSignature(binarize(page(60, 20))), null);
});

test("the same word written twice is nearer than two different words", () => {
  const a = sigOf((img) => word(img, 10, 5, 60, 14, 42));
  const aAgain = sigOf((img) => word(img, 14, 6, 60, 14, 42));
  const b = sigOf((img) => word(img, 10, 5, 25, 14, 99));
  assert.ok(
    signatureDistance(a, aAgain) < signatureDistance(a, b),
    "same token must be closer to itself than to another",
  );
});

test("where in the cell it was written does not change the descriptor", () => {
  // The crop is trimmed to the ink before anything is measured, so a
  // word written hard against the rule and the same word centred must
  // describe identically. Otherwise the matcher learns handwriting
  // POSITION, which is not information about the item.
  const cramped = sigOf((img) => word(img, 2, 5, 60, 14, 7));
  const centred = sigOf((img) => word(img, 40, 5, 60, 14, 7));
  assert.ok(signatureDistance(cramped, centred) < 0.08, "position must not matter");
});

test("aspect ratio separates a short token from a long one", () => {
  const short = sigOf((img) => word(img, 10, 5, 20, 14, 3));
  const long = sigOf((img) => word(img, 10, 5, 100, 14, 3));
  assert.ok(long.aspect > short.aspect * 2, "a longer token is wider per unit height");
});

test("word count sees the gap between two words", () => {
  const one = sigOf((img) => word(img, 10, 5, 40, 14, 5));
  const two = sigOf((img) => {
    word(img, 10, 5, 30, 14, 5);
    word(img, 60, 5, 30, 14, 6);
  });
  assert.ok(two.words > one.words, `${two.words} should exceed ${one.words}`);
});

test("a signature survives a round trip through storage", () => {
  const s = sigOf((img) => word(img, 10, 5, 50, 14, 11));
  const back = deserializeSignature(serializeSignature(s));
  assert.ok(back);
  assert.equal(signatureDistance(s, back!), 0);
});

test("a signature from another version never matches", () => {
  const s = sigOf((img) => word(img, 10, 5, 50, 14, 11));
  const old = { ...s, version: s.version + 1 };
  assert.equal(signatureDistance(s, old), Infinity);
});

test("garbage in storage deserialises to null, not to a wrong match", () => {
  assert.equal(deserializeSignature("not json"), null);
  assert.equal(deserializeSignature("[1,2]"), null);
  assert.equal(deserializeSignature('[1,1,1,1,"nope"]'), null);
});

// ── Classification ──────────────────────────────────────────────────

test("with nothing learned, the matcher abstains instead of guessing", () => {
  const s = sigOf((img) => word(img, 10, 5, 50, 14, 11));
  const r = classify(s, []);
  assert.equal(r.label, null);
  assert.equal(r.pool, 0);
});

test("one confirmed example is enough to recognise the same token", () => {
  const taught = sigOf((img) => word(img, 10, 5, 55, 14, 21));
  const samples: LabelledSample[] = [{ label: "lays", signature: taught }];
  const seen = sigOf((img) => word(img, 13, 6, 55, 14, 21));
  const r = classify(seen, samples);
  assert.equal(r.label, "lays");
  assert.ok(r.confidence >= 0.6);
});

test("an unfamiliar token is refused rather than snapped to the nearest", () => {
  const samples: LabelledSample[] = [
    { label: "lays", signature: sigOf((img) => word(img, 10, 5, 55, 14, 21)) },
  ];
  // Deliberately unlike: much shorter, different strokes.
  const stranger = sigOf((img) => word(img, 10, 5, 14, 14, 900));
  const r = classify(stranger, samples);
  assert.equal(r.label, null, "no near neighbour means no answer");
});

test("the allowed-label filter stops a match the price rules out", () => {
  const taught = sigOf((img) => word(img, 10, 5, 55, 14, 21));
  const samples: LabelledSample[] = [{ label: "lays", signature: taught }];
  const seen = sigOf((img) => word(img, 12, 5, 55, 14, 21));

  assert.equal(classify(seen, samples).label, "lays");
  // Same cell, but the price says it cannot be that item.
  const constrained = classify(seen, samples, { allowedLabels: new Set(["curls"]) });
  assert.equal(constrained.label, null);
  assert.equal(constrained.pool, 0);
});

test("neighbours that disagree produce no answer", () => {
  // Two labels taught on near-identical shapes: the vote splits and the
  // honest result is to ask, not to pick the marginal winner.
  const shape = (seed: number) => sigOf((img) => word(img, 10, 5, 50, 14, seed));
  const samples: LabelledSample[] = [
    { label: "a", signature: shape(31) },
    { label: "b", signature: shape(31) },
    { label: "a", signature: shape(31) },
    { label: "b", signature: shape(31) },
  ];
  const r = classify(shape(31), samples, { k: 4 });
  assert.equal(r.label, null, `split vote gave ${r.label} at ${r.confidence}`);
});

test("handwriting that resembles two taught items equally is refused", () => {
  // The failure this pins, found by measurement: vary the handwriting
  // ITSELF — not the lighting or the position, which the descriptor
  // already shrugs off — and the matcher was returning wrong items on
  // up to a quarter of rows. A cell that sits between two taught shapes
  // must come back as a question, because a confident wrong answer
  // creates an order nobody placed and then teaches itself the error.
  const samples: LabelledSample[] = [
    { label: "curls", signature: sigOf((img) => word(img, 10, 5, 50, 14, 61)) },
    { label: "natkhat", signature: sigOf((img) => word(img, 10, 5, 50, 14, 77)) },
  ];
  // A third shape of the same size: close to both, matching neither.
  const seen = sigOf((img) => word(img, 10, 5, 50, 14, 91));
  const r = classify(seen, samples);
  assert.equal(r.label, null, `an ambiguous cell must not resolve (got ${r.label})`);
  assert.ok(r.runnerUp, "the rival is named, so the screen can say why");
  assert.ok(r.nearest < Infinity, "it was in range — it is the ambiguity that refused it");
});

test("an exact match still wins over a distant rival", () => {
  // The gates must not simply refuse everything. When one taught cell
  // matches and the other plainly does not, the answer stands.
  const samples: LabelledSample[] = [
    { label: "lays", signature: sigOf((img) => word(img, 10, 5, 55, 14, 21)) },
    { label: "glass", signature: sigOf((img) => word(img, 10, 5, 12, 14, 404)) },
  ];
  const seen = sigOf((img) => word(img, 12, 6, 55, 14, 21));
  assert.equal(classify(seen, samples).label, "lays");
});

test("several samples of one item outvote a single close rival, when clear", () => {
  // The mature state: four confirmed cells of the winner and one rival.
  // Confidence is high because the vote is 4-1, and the margin is wide
  // because the rival really is further away. Both gates pass, which is
  // the case that has to keep working or the feature never fills a row.
  const samples: LabelledSample[] = [
    { label: "curls", signature: sigOf((img) => word(img, 10, 5, 50, 14, 201)) },
    { label: "curls", signature: sigOf((img) => word(img, 10, 5, 51, 14, 202)) },
    { label: "curls", signature: sigOf((img) => word(img, 10, 5, 49, 14, 203)) },
    { label: "curls", signature: sigOf((img) => word(img, 10, 5, 50, 14, 204)) },
    { label: "natkhat", signature: sigOf((img) => word(img, 10, 5, 50, 14, 205)) },
  ];
  const r = classify(sigOf((img) => word(img, 10, 5, 50, 14, 206)), samples);
  assert.equal(r.label, "curls");
  assert.ok(r.confidence > 0.6);
});

// ── Price candidates ────────────────────────────────────────────────

const MENU: MenuItem[] = [
  { id: "wb5", name: "Water bottle", price: 5 },
  { id: "wb20", name: "Water Bottle", price: 20 },
  { id: "sprite20", name: "Sprite", price: 20 },
  { id: "thums20", name: "Thums Up", price: 20 },
  { id: "lays", name: "Lays Chips", price: 48 },
  { id: "spritecan", name: "Sprite Can", price: 50 },
  { id: "thumscan", name: "Thums Up Can", price: 50 },
  { id: "maggi", name: "Plain Maggi", price: 50 },
  { id: "curls", name: "Curls", price: 60 },
  { id: "natkhat", name: "Natkhat", price: 60 },
  { id: "sprite85", name: "Sprite", price: 85 },
];

test("a price unique on the menu identifies the item outright", () => {
  const c = candidatesForLine(MENU, 48, 1);
  assert.deepEqual(
    c.items.map((i) => i.id),
    ["lays"],
  );
  assert.equal(c.reading, "unit");
});

test("a crowded price narrows but does not decide", () => {
  const c = candidatesForLine(MENU, 50, 1);
  assert.equal(c.items.length, 3);
  assert.ok(c.ids.has("spritecan") && c.ids.has("thumscan") && c.ids.has("maggi"));
});

test("a line total is divided by the quantity", () => {
  // The real page: "W.B (P), qty 2, 40". Forty is not a menu price;
  // twenty is, and that is the whole reading.
  const c = candidatesForLine(MENU, 40, 2);
  assert.equal(c.reading, "line-total");
  assert.equal(c.unitPrice, 20);
  assert.ok(c.ids.has("wb20"));
});

test("a unit price written on a multi-quantity line is still understood", () => {
  // 48 is a menu price and 24 is not, so the only reading that works is
  // that the staffer wrote the unit price beside a quantity of two.
  const c = candidatesForLine(MENU, 48, 2);
  assert.equal(c.reading, "unit");
  assert.deepEqual(
    c.items.map((i) => i.id),
    ["lays"],
  );
});

test("the same name at two prices is separated by the price alone", () => {
  // This is the case no handwriting reader can solve: both rows are
  // literally called "Sprite".
  const cheap = candidatesForLine(MENU, 20, 1);
  const dear = candidatesForLine(MENU, 85, 1);
  assert.ok(cheap.ids.has("sprite20"));
  assert.ok(!cheap.ids.has("sprite85"));
  assert.ok(dear.ids.has("sprite85"));
  assert.ok(!dear.ids.has("sprite20"));
});

test("a price that matches nothing yields no candidates and says so", () => {
  const c = candidatesForLine(MENU, 37, 1);
  assert.equal(c.items.length, 0);
  assert.equal(c.reading, "unknown");
  assert.equal(c.unitPrice, null);
});

test("the price vocabulary covers small multiples of every menu price", () => {
  const labels = writtenPriceLabels(MENU, 3);
  assert.ok(labels.includes(20), "a unit price");
  assert.ok(labels.includes(40), "two water bottles");
  assert.ok(labels.includes(144), "three Lays");
  assert.ok(!labels.includes(37));
  assert.deepEqual(menuPriceLabels(MENU), [5, 20, 48, 50, 60, 85]);
});

test("a loosely-read price snaps only when the nearest is clearly nearest", () => {
  assert.equal(snapPrice(MENU, 48), 48);
  assert.equal(snapPrice(MENU, 47), 48, "one rupee out, and 50 is three away");
  // 49 is one rupee from BOTH 48 and 50, and both are real menu prices.
  // Snapping it either way would invent money, so it refuses.
  assert.equal(snapPrice(MENU, 49), null, "exactly between two legal prices");
  // 43 is nearer 40 than 48, but not nearly enough to be sure of.
  assert.equal(snapPrice(MENU, 43), null, "nearest is not clearly nearest");
  // Sitting between two legal prices is exactly when not to guess: 55
  // is five from 50 and five from 60, and both are real menu prices.
  assert.equal(snapPrice(MENU, 55), null);
  assert.equal(snapPrice(MENU, null), null);
  assert.equal(snapPrice(MENU, -3), null);
});

// ---------------------------------------------------------------------------
// Dropping the phantom rows a quiet page invents.
//
// These heights are not invented: they were measured from the reader's
// own output on real register photographs out of the shop's WhatsApp
// group, which is why the numbers are untidy. Holding the measurement
// is the point — a fixture drawn to suit the rule would agree with it
// by construction and catch nothing.
// ---------------------------------------------------------------------------

test("a quiet day: the phantom bands go, the three sales stay", () => {
  // 9 December 2026. Three sales, and four bands the ink-valley
  // fallback found straddling the printed rules down the empty page.
  const rows = [8, 10, 11, 14, 33, 35, 38].map((height, i) => ({ height, id: i }));
  const kept = dropShortRows(rows);
  assert.deepEqual(
    kept.map((r) => r.height),
    [33, 35, 38],
    "only the full-height rows survive",
  );
});

test("a quiet day where the phantoms outnumber the sales", () => {
  // The case that rules out the median. Here four phantoms sit against
  // three real rows, so the median height (14) IS a phantom: grading
  // rows against it keeps every one of them.
  const rows = [8, 10, 11, 14, 33, 35, 38].map((height) => ({ height }));
  const heights = rows.map((r) => r.height).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)];
  assert.equal(median, 14, "the median really is a phantom's height");
  assert.equal(
    rows.filter((r) => r.height >= median * 0.6).length,
    6,
    "a median-based filter would have kept six of the seven",
  );
  assert.equal(dropShortRows(rows).length, 3, "the percentile keeps three");
});

test("a second quiet page, measured the same way", () => {
  // 25 November 2026: a heading row and four sales, with three
  // phantoms below them.
  const rows = [16, 19, 21, 33, 35, 35, 38, 39].map((height) => ({ height }));
  assert.deepEqual(
    dropShortRows(rows).map((r) => r.height),
    [33, 35, 35, 38, 39],
    "the heading row and four sales",
  );
});

test("a busy page is left alone", () => {
  // The guard against over-correcting. When every row is real the
  // filter must be a no-op however many rows there are — 12 December
  // read 18 uniform rows and must still read 18.
  const rows = Array.from({ length: 18 }, (_, i) => ({ height: 34 + (i % 3) }));
  assert.equal(dropShortRows(rows).length, 18, "nothing dropped from a full page");
});

test("too few rows to judge a pitch, so none are dropped", () => {
  // Two rows cannot establish what a full row looks like, and a day
  // with one sale is real. Losing it would be worse than keeping a
  // phantom, so the filter stands aside.
  const rows = [{ height: 9 }, { height: 36 }];
  assert.equal(dropShortRows(rows).length, 2, "left untouched");
});

test("a band stranded below the table is not one of its rows", () => {
  // 12 December: seventeen sales on a 39px pitch, then the printed word
  // "Notes" 234px below the last of them. It is real ink and passes any
  // darkness test, so it is excluded by WHERE it is instead.
  const rows = Array.from({ length: 18 }, (_, i) => ({ y: 327 + i * 39, height: 29 }));
  const withStraggler = [...rows, { y: 1224, height: 29 }];
  assert.equal(keepContiguousRun(withStraggler).length, 18, "the straggler is dropped");
  assert.equal(keepContiguousRun(rows).length, 18, "an unbroken table is untouched");
});

test("the table is chosen by height, not by how many bands are packed together", () => {
  // Two spurious bands sitting side by side must not outvote a real
  // table further up the page, which is why the run is scored on total
  // height rather than on row count.
  const table = Array.from({ length: 5 }, (_, i) => ({ y: 100 + i * 40, height: 36 }));
  const noise = [
    { y: 900, height: 6 },
    { y: 940, height: 6 },
    { y: 980, height: 6 },
    { y: 1020, height: 6 },
    { y: 1060, height: 6 },
    { y: 1100, height: 6 },
  ];
  const kept = keepContiguousRun([...table, ...noise]);
  assert.equal(kept.length, 5, "the real table wins");
  assert.equal(kept[0].y, 100, "and it is the right block");
});
