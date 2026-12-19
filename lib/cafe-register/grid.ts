/**
 * Finding the table on a photographed register page.
 *
 * The register is a ruled book and the staff draw their own column
 * rules down it in pen. Those pen rules are the strongest, most
 * reliable feature on the page — far stronger than any letter — so the
 * whole geometry is recovered from them rather than from the printed
 * diary lines, which are faint, and rather than from the writing, which
 * is not straight.
 *
 * ── Why this fails loudly instead of quietly ─────────────────────────
 *
 * Classical segmentation degrades badly: a page shot at an angle does
 * not produce slightly-wrong cells, it produces cells that straddle two
 * columns and read a price as an item. There is no confidence score
 * that catches that honestly. So the contract here is that `findGrid`
 * returns a grid *and the evidence for it*, and the screen draws that
 * grid over the photograph. A human confirming "yes, those are the
 * columns" in one glance is worth more than any heuristic, and it is
 * the only check that actually works on a bad photo.
 */

import { straightenPage } from "./dewarp";
import {
  binarize,
  columnInk,
  rowInk,
  type Binary,
  type Gray,
  type Rect,
} from "./raster";

export type Grid = {
  /** x of each detected vertical rule, left to right. */
  columnRules: number[];
  /** One rect per detected writing row, in page order. */
  rows: Rect[];
  /** The table's outer box, from the first rule to the last. */
  bounds: Rect;
  /** Rotation applied before detection, in degrees. For the overlay. */
  skewDegrees: number;
  /** Set when the page does not look like a table at all. */
  warning: string | null;
};

/** Cells of one row, split by the column rules. */
export function rowCells(grid: Grid, row: Rect): Rect[] {
  const cells: Rect[] = [];
  for (let i = 0; i < grid.columnRules.length - 1; i++) {
    // Inset by a couple of pixels so the rule itself is never inside the
    // cell. A rule left in the crop is ink on every sample of that
    // column, which is a constant the descriptor cannot see past — it
    // would make every item in a column look slightly alike.
    const x0 = grid.columnRules[i] + 2;
    const x1 = grid.columnRules[i + 1] - 2;
    cells.push({ x: x0, y: row.y, width: Math.max(0, x1 - x0), height: row.height });
  }
  return cells;
}

/**
 * Estimate page rotation from the vertical rules.
 *
 * A pen rule drawn down a page is straight; if the photo is rotated,
 * that rule smears across several x positions and the column-ink
 * profile flattens. So the rotation that makes the profile SPIKIEST is
 * the rotation that undoes the camera. Sum of squares is the measure —
 * total ink is constant under rotation, so concentrating it into fewer
 * columns is exactly what raises the sum of squares.
 *
 * Searched coarsely then finely: a phone held by a person is within a
 * few degrees, and spending the budget there beats scanning ±45° for a
 * case that does not happen.
 */
export function estimateSkew(bin: Binary, maxDegrees = 4): number {
  const coarse = search(bin, -maxDegrees, maxDegrees, 0.5);
  const shear = search(bin, coarse - 0.5, coarse + 0.5, 0.1);

  // NEGATED, because the search and the rotation speak opposite
  // conventions and this function's job is to answer in the rotation's.
  //
  // shearedColumnEnergy moves a pixel x -> x + (y - midY) * tan(deg), so
  // the angle that stacks a tilted rule into one column is the NEGATIVE
  // of the page's actual tilt. rotateGray(img, deg) does the reverse: it
  // straightens a source line whose x grows with y at +tan(deg).
  //
  // findGrid fed one straight into the other, so every page was rotated
  // the WRONG WAY and its skew doubled. On the first real photograph the
  // page leaned +1.6 degrees, this returned -1.6, and the correction
  // took it to about 3.2 — enough to smear a vertical rule ~36px
  // sideways over the height of the table, which is wider than the gap
  // that separates two rules. Column detection then found thirteen
  // "rules" (mostly the printed calendar in the header) instead of five,
  // and row detection had nothing coherent to work with.
  //
  // It survived every synthetic test because a drawn page has no skew:
  // rotating it the wrong way by 0.0 degrees is still 0.0 degrees.
  //
  // Returning the page's REAL tilt also makes the number meaningful to
  // the caller, which reports it to the admin.
  return -shear;
}

function search(bin: Binary, lo: number, hi: number, step: number): number {
  let best = 0;
  let bestScore = -1;
  for (let deg = lo; deg <= hi + 1e-9; deg += step) {
    const score = shearedColumnEnergy(bin, deg);
    if (score > bestScore) {
      bestScore = score;
      best = deg;
    }
  }
  return best;
}

/** Sum of squares of the column profile, as if the page were rotated by
 *  `deg`. Sheared rather than rotated because the two are the same to
 *  within a pixel at these angles and shearing costs no resample. */
function shearedColumnEnergy(bin: Binary, deg: number): number {
  const t = Math.tan((deg * Math.PI) / 180);
  const counts = new Float64Array(bin.width);
  const midY = bin.height / 2;
  for (let y = 0; y < bin.height; y++) {
    const shift = Math.round((y - midY) * t);
    const row = y * bin.width;
    for (let x = 0; x < bin.width; x++) {
      if (!bin.data[row + x]) continue;
      const tx = x + shift;
      if (tx >= 0 && tx < bin.width) counts[tx]++;
    }
  }
  let energy = 0;
  for (let i = 0; i < counts.length; i++) energy += counts[i] * counts[i];
  return energy;
}

/** Rotate a greyscale image about its centre, bilinear, white outside. */
export function rotateGray(img: Gray, deg: number): Gray {
  if (Math.abs(deg) < 0.05) return img;
  const { width: w, height: h } = img;
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = w / 2;
  const cy = h / 2;
  const out = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Inverse map: where in the SOURCE does this destination pixel
      // come from. Forward mapping leaves unfilled holes.
      const dx = x - cx;
      const dy = y - cy;
      const sx = cos * dx + sin * dy + cx;
      const sy = -sin * dx + cos * dy + cy;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const p = y0 * w + x0;
      const v =
        img.data[p] * (1 - fx) * (1 - fy) +
        img.data[p + 1] * fx * (1 - fy) +
        img.data[p + w] * (1 - fx) * fy +
        img.data[p + w + 1] * fx * fy;
      out[y * w + x] = v;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Vertical pen rules, as x positions.
 *
 * A rule is ink down most of the page height. `minHeightShare` is what
 * "most" means and is the one number worth understanding: too high and
 * a rule that stops short of the last row is missed, splitting two
 * columns into one and feeding the matcher an item cell with a price
 * in it; too low and a column of ticks — which is also ink down most of
 * the page — becomes a rule. 0.5 sits between those on a full page.
 */
export function findColumnRules(
  bin: Binary,
  opts: { minHeightShare?: number; minGap?: number; minPeakShare?: number } = {},
): number[] {
  const minGap = opts.minGap ?? Math.max(8, Math.round(bin.width / 40));
  const profile = columnInk(bin);

  // Measured against the TALLEST column of ink on the page, not against
  // the image height. A photograph never has the table filling the
  // frame — there is a margin, a header, the desk, the facing page — so
  // a threshold of "half the image" demands a rule longer than the
  // table and finds nothing at all. Synthetic pages hid this completely
  // because a drawn page fills its own canvas; measured on a frame the
  // table filled less than half of, detection returned zero rules.
  //
  // Relative to the peak, the only thing that matters is that a rule is
  // much taller than the writing beside it, which is true at any zoom.
  let peak = 0;
  for (let x = 0; x < profile.length; x++) if (profile[x] > peak) peak = profile[x];
  const relative = peak * (opts.minPeakShare ?? 0.55);
  // A floor so a blank page cannot nominate its own grain as a rule:
  // whatever the peak, a rule has to run down a real part of the frame.
  const floor = bin.height * (opts.minHeightShare ?? 0.12);
  const threshold = Math.max(relative, floor);
  if (peak < floor) return [];

  // Collect runs of columns over threshold, then take each run's
  // centre of mass. A pen line is two to four pixels wide after
  // downscaling, and its centre is more stable than its first pixel.
  const rules: number[] = [];
  let runStart = -1;
  let runWeight = 0;
  let runMoment = 0;
  for (let x = 0; x <= bin.width; x++) {
    const over = x < bin.width && profile[x] >= threshold;
    if (over) {
      if (runStart < 0) {
        runStart = x;
        runWeight = 0;
        runMoment = 0;
      }
      runWeight += profile[x];
      runMoment += profile[x] * x;
    } else if (runStart >= 0) {
      rules.push(Math.round(runMoment / runWeight));
      runStart = -1;
    }
  }

  // Merge rules closer together than a cell could plausibly be. A
  // double-drawn rule (the staff go over it twice) otherwise becomes
  // two rules with a zero-width column between them, and that empty
  // column shifts every later column's meaning by one.
  const merged: number[] = [];
  for (const r of rules) {
    if (merged.length && r - merged[merged.length - 1] < minGap) {
      merged[merged.length - 1] = Math.round((merged[merged.length - 1] + r) / 2);
    } else {
      merged.push(r);
    }
  }
  return merged;
}

/**
 * Writing rows, found from the gaps between them.
 *
 * Deliberately NOT from the printed diary lines. Those are faint enough
 * to vanish under adaptive thresholding on a dim photo, and the staff
 * do not always write between them — a descender from one row crosses
 * into the next. The reliable signal is that there is ink where a row
 * is and almost none between rows, so rows are the peaks of the
 * horizontal ink profile and the splits are its valleys.
 *
 * The column rules are excluded from the profile first. They put ink on
 * EVERY row, so leaving them in raises the floor until the valleys
 * disappear and the whole table reads as one tall row.
 */
export function findRows(
  bin: Binary,
  columnRules: number[],
  opts: { minRowHeight?: number; inkThreshold?: number } = {},
): Rect[] {
  if (columnRules.length < 2) return [];
  const left = columnRules[0];
  const right = columnRules[columnRules.length - 1];
  const width = right - left;
  if (width <= 0) return [];

  const minRowHeight = opts.minRowHeight ?? Math.max(6, Math.round(bin.height / 120));

  // Sum ink over the CELL INTERIORS only, skipping a margin either side
  // of every rule.
  //
  // This used to measure the whole band and subtract a flat allowance of
  // one pixel per rule. That is wrong whenever a rule is more than a
  // pixel wide, which after downscaling it always is: seven rules three
  // pixels thick put 21 ink pixels on EVERY row, the allowance removed
  // nine, and the remaining twelve sat above the valley threshold on
  // every row of the page. The profile therefore had no valleys at all
  // and the entire table came back as ONE row.
  //
  // Excluding the rules by position is exact and needs no estimate of
  // how thick they are. The margin covers a rule drawn slightly wobbly
  // and the blur that downscaling puts either side of it.
  const margin = Math.max(2, Math.round(bin.width / 300));
  const cleaned = new Float64Array(bin.height);
  for (let i = 0; i < columnRules.length - 1; i++) {
    const x0 = columnRules[i] + margin;
    const x1 = columnRules[i + 1] - margin;
    if (x1 <= x0) continue;
    const band = rowInk(bin, { x: x0, y: 0, width: x1 - x0, height: bin.height });
    for (let y = 0; y < band.length; y++) cleaned[y] += band[y];
  }

  // Threshold relative to the page's own busiest row, not an absolute
  // count, because a downscaled photo and a full-size one differ by an
  // order of magnitude in pixels per stroke.
  let peak = 0;
  for (const v of cleaned) if (v > peak) peak = v;
  if (peak <= 0) return [];
  const threshold = Math.max(1, peak * (opts.inkThreshold ?? 0.08));

  const bands: Rect[] = [];
  let start = -1;
  for (let y = 0; y <= cleaned.length; y++) {
    const on = y < cleaned.length && cleaned[y] >= threshold;
    if (on && start < 0) start = y;
    else if (!on && start >= 0) {
      const height = y - start;
      if (height >= minRowHeight) {
        bands.push({ x: left, y: start, width, height });
      }
      start = -1;
    }
  }

  // Join bands separated by a hairline gap. A word with no descenders
  // sitting above a word with none below it can leave a one-pixel
  // valley in the middle of a single written row; splitting there
  // creates a phantom row with half a letter in it.
  const joined: Rect[] = [];
  const minGap = Math.max(2, Math.round(minRowHeight / 2));
  for (const b of bands) {
    const prev = joined[joined.length - 1];
    if (prev && b.y - (prev.y + prev.height) < minGap) {
      prev.height = b.y + b.height - prev.y;
    } else {
      joined.push({ ...b });
    }
  }
  return joined;
}

/**
 * The whole geometry pass: deskew, binarize, rules, rows.
 *
 * Returns a grid even when it is poor, with `warning` set. Refusing to
 * return anything would leave the screen with nothing to draw, and a
 * visibly wrong grid tells the admin far more than an error message —
 * they can see it has put the Price rule through the middle of the
 * Item column and simply re-shoot.
 */
/**
 * Add the table's outer edges to the list of internal rules.
 *
 * A ruled page is drawn, not printed: the writer rules the lines that
 * SEPARATE the columns and lets the page's own edges close the table at
 * each side. The first real register photograph had five pen rules for
 * six columns, so pairing consecutive rules produced four cells and
 * silently dropped the Item and Cash columns — the two that matter most,
 * one being the thing being bought and the other half the payment.
 *
 * The edges are found as ink, not assumed: a page shot with its margins
 * usually shows the sheet's edge as a strong column, and when it does
 * not we fall back to how far the rows' own ink actually reaches.
 */
export function withTableEdges(bin: Binary, rules: number[]): number[] {
  if (rules.length < 2) return rules;
  const profile = columnInk(bin);
  let peak = 0;
  for (const v of profile) if (v > peak) peak = v;
  const minGap = Math.max(8, Math.round(bin.width / 40));
  // A table edge is weaker than an internal rule — it is often just the
  // sheet against the desk — so it gets a lower bar than findColumnRules
  // uses, but still has to run down a real part of the page.
  let weakest = Infinity;
  for (const r of rules) {
    const v = r >= 0 && r < profile.length ? profile[r] : 0;
    if (v < weakest) weakest = v;
  }
  const edgeFloor = Math.min(peak * 0.25, Number.isFinite(weakest) ? weakest * 0.22 : peak * 0.25);

  const bestIn = (from: number, to: number): number | null => {
    let bx = -1;
    let bv = edgeFloor;
    for (let x = Math.max(0, from); x < Math.min(bin.width, to); x++) {
      if (profile[x] > bv) { bv = profile[x]; bx = x; }
    }
    return bx >= 0 ? bx : null;
  };

  const out = [...rules];
  const left = bestIn(0, rules[0] - minGap);
  if (left !== null) out.unshift(left);
  const right = bestIn(rules[rules.length - 1] + minGap, bin.width);
  if (right !== null) out.push(right);
  return out;
}

/**
 * Find rows from the page's PRINTED rules, not from gaps in the writing.
 *
 * This register is a pre-printed diary: every row already has a line
 * under it, evenly spaced, and the writer works between them. Reading
 * those lines is far more reliable than looking for valleys in the ink,
 * because handwriting does not respect its row — a descender, a bracket
 * or a tall "P" crosses into the row below and welds the two together
 * in an ink profile, while the printed line underneath stays exactly
 * where it is.
 *
 * The pitch is the robust part. Lines that handwriting covers are simply
 * missing from the detections, so the gaps between what we DO find come
 * out as one pitch, two pitches, three. Dividing each gap by its nearest
 * whole number of pitches recovers the true spacing from a page where
 * half the lines are obscured, and the ladder is then rebuilt complete.
 *
 * Returns null when the page has too few printed lines to fit a pitch —
 * plain paper, or a page ruled only by hand — and the caller falls back
 * to the ink-valley method.
 */
export function findRuledRows(
  bin: Binary,
  left: number,
  right: number,
  opts: { minShare?: number; top?: number; bottom?: number } = {},
): { rows: Rect[]; lines: number[]; pitch: number } | null {
  const width = right - left;
  if (width < 40) return null;
  const yFrom = Math.max(0, opts.top ?? 0);
  const yTo = Math.min(bin.height, opts.bottom ?? bin.height);
  if (yTo - yFrom < 40) return null;
  const closeGap = Math.max(4, Math.round(width / 90));
  const minRun = width * (opts.minShare ?? 0.45);

  // Longest horizontal run on each scanline, small gaps closed so that a
  // word sitting on the line does not cut it in two.
  const hits: { y: number; run: number }[] = [];
  for (let y = yFrom; y < yTo; y++) {
    const row = y * bin.width;
    let cur = 0;
    let gap = 0;
    let best = 0;
    for (let x = left; x < right; x++) {
      if (bin.data[row + x]) { cur += gap + 1; gap = 0; if (cur > best) best = cur; }
      else { gap++; if (gap > closeGap) { cur = 0; gap = 0; } }
    }
    if (best >= minRun) hits.push({ y, run: best });
  }
  if (hits.length < 4) return null;

  // One line is several scanlines thick; keep the strongest of each band.
  const lines: number[] = [];
  let band: { y: number; run: number } = hits[0];
  for (let i = 1; i <= hits.length; i++) {
    const h = hits[i];
    if (h && h.y - hits[i - 1].y <= 4) { if (h.run > band.run) band = h; continue; }
    lines.push(band.y);
    if (h) band = h;
  }
  if (lines.length < 4) return null;

  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) gaps.push(lines[i] - lines[i - 1]);
  const sorted = [...gaps].sort((a, b) => a - b);
  const baseline = sorted[Math.floor(sorted.length * 0.25)];
  if (!baseline || baseline < 8) return null;

  const unit: number[] = [];
  for (const g of gaps) {
    const k = Math.round(g / baseline);
    if (k >= 1 && k <= 8 && Math.abs(g / k - baseline) < baseline * 0.35) unit.push(g / k);
  }
  if (unit.length < 3) return null;
  unit.sort((a, b) => a - b);
  const pitch = unit[Math.floor(unit.length / 2)];
  if (pitch < 8) return null;

  // Rebuild the ladder across the WHOLE table, not just the span of the
  // lines we happened to detect, snapping to a real line where there is
  // one and stepping by the pitch where there is not.
  //
  // Extending backwards matters as much as forwards. A line under a
  // heavily written row is broken into short pieces by the writing
  // itself, so the busiest rows — the ones at the top of a day's
  // trading — are exactly the lines least likely to be detected. On the
  // first real page the first six written rows were all missing for
  // this reason and the table appeared to start a third of the way
  // down. The pitch is known from the clean lines lower down; there is
  // no reason to let an undetected line hide a row that the pitch can
  // place perfectly well.
  const snap = (y: number): number => {
    let best = y;
    let bestD = pitch * 0.3;
    for (const l of lines) {
      const d = Math.abs(l - y);
      if (d < bestD) { bestD = d; best = l; }
    }
    return Math.round(best);
  };
  const ladder: number[] = [];
  for (let y = lines[0] - pitch; y >= yFrom - pitch * 0.5; y -= pitch) ladder.unshift(snap(y));
  for (let y = lines[0]; y <= yTo + pitch * 0.5; y += pitch) ladder.push(snap(y));
  if (ladder.length < 3) return null;

  // Inset enough to leave the PRINTED LINE outside the row.
  //
  // At 6% of the pitch the band still contained the diary's own rule,
  // which is ink straight across every cell in the row — the two tick
  // columns included. hasMark then saw a "mark" in the Cash column of
  // every row, read.ts correctly treated online+cash as a contradiction
  // rather than a sum, and the payment came back null on fourteen rows
  // out of seventeen. The line is a few pixels thick and the ladder can
  // sit a pixel or two off it, so the inset has to clear both.
  const inset = Math.max(3, Math.round(pitch * 0.14));
  const rows: Rect[] = [];
  for (let i = 0; i < ladder.length - 1; i++) {
    const y0 = ladder[i] + inset;
    const y1 = ladder[i + 1] - inset;
    if (y1 - y0 < 6) continue;
    rows.push({ x: left, y: y0, width, height: y1 - y0 });
  }
  return { rows, lines, pitch };
}

/**
 * How far down the page the table actually runs.
 *
 * The ladder of printed lines does not know where the table starts: a
 * diary page has a printed calendar, a date and a masthead above it,
 * and the first real photograph put nine phantom rows up there before
 * the first item — the ladder had simply extrapolated its pitch over
 * the header.
 *
 * The ruled COLUMNS are the honest boundary. They are drawn by hand, in
 * one stroke, from the top of the table to the bottom, so the span over
 * which they carry ink is the span the table occupies. Taking the
 * median across rules keeps one short or overrun stroke from deciding
 * it alone.
 */
export function tableVerticalExtent(
  bin: Binary,
  rules: number[],
): { top: number; bottom: number } {
  const tops: number[] = [];
  const bottoms: number[] = [];
  // Gaps this small are the pen lifting or the paper's texture; a break
  // longer than this means the stroke has genuinely ended.
  const closeGap = Math.max(8, Math.round(bin.height / 60));

  for (const x of rules) {
    // The LONGEST CONTIGUOUS run, not the first and last ink.
    //
    // First-to-last was the obvious thing and it was useless: a diary
    // page has a printed calendar, a masthead and a shadow across the
    // top, so nearly every column has some ink near y=0. Measured that
    // way all seven rules "ran" from y~10 to y~1270, the extent was the
    // whole image, and the clip did nothing at all.
    let best = 0;
    let bestStart = -1;
    let start = -1;
    let last = -1;
    let gap = 0;
    for (let y = 0; y < bin.height; y++) {
      if (bin.data[y * bin.width + x]) {
        if (start < 0) start = y;
        last = y;
        gap = 0;
      } else if (start >= 0) {
        gap++;
        if (gap > closeGap) {
          if (last - start > best) { best = last - start; bestStart = start; }
          start = -1;
          gap = 0;
        }
      }
    }
    if (start >= 0 && last - start > best) { best = last - start; bestStart = start; }
    if (bestStart >= 0 && best > bin.height * 0.2) { tops.push(bestStart); bottoms.push(bestStart + best); }
  }

  if (!tops.length) return { top: 0, bottom: bin.height };
  const mid = (a: number[]) => { const v = [...a].sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
  return { top: mid(tops), bottom: mid(bottoms) };
}

/**
 * Drop bands too short to be a line of the book.
 *
 * A register's rows are one ruled pitch tall and all alike, so the page's
 * own row heights give the pitch, measured rather than assumed. The
 * ink-valley fallback does not know that: over the empty half of a quiet
 * page the only ink left is the printed rules themselves, and it returns a
 * band straddling each one. On a real 9 December page with three sales
 * those came back 8-21px tall beside real rows of 33-39px.
 *
 * Height is the discriminator and density is not, which is worth stating
 * because the obvious guard fails: those phantom bands measured 15-26%
 * interior ink against the real rows' 13-21% — i.e. DENSER, because a band
 * hugging a printed rule is mostly rule. No ink threshold could separate them.
 *
 * The statistic is the 75th percentile and NOT the median, which is the
 * obvious choice and quietly fails: on a quiet page the phantoms OUTNUMBER
 * the real rows (seven bands for three sales), so they drag the median down
 * to their own size and the filter grades them against themselves. An upper
 * percentile is safe here for a reason specific to this defect — a phantom
 * band is only ever SHORTER than a true row, never taller, so the tall end
 * of the distribution is all genuine however many phantoms there are.
 */
export function dropShortRows<T extends { height: number }>(rows: T[]): T[] {
  if (rows.length < 3) return rows;
  const heights = rows.map((r) => r.height).sort((a, b) => a - b);
  const pitch = heights[Math.floor(heights.length * 0.75)];
  return rows.filter((r) => r.height >= pitch * 0.6);
}

/**
 * Keep the table's own block of rows and drop anything stranded away
 * from it.
 *
 * A register's lines are consecutive at one pitch; the table is a
 * block, not a scatter. What is NOT part of it is the stray band the
 * reader finds further down the sheet — the printed word "Notes", a
 * heavy show-through from the facing page — which survives an ink or
 * darkness test perfectly well because it genuinely is ink. It is
 * excluded by WHERE it is, not by how dark it is: on one page the
 * straggler sat 234px below the last sale on a 39px pitch.
 *
 * The run is chosen by total height rather than by row count, so a
 * couple of spurious bands packed together can never outvote the real
 * table.
 */
export function keepContiguousRun<T extends { y: number; height: number }>(rows: T[]): T[] {
  if (rows.length < 3) return rows;
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i].y - sorted[i - 1].y);
  const pitch = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  if (!pitch || pitch <= 0) return rows;

  const limit = pitch * 1.8;
  let bestStart = 0;
  let bestEnd = 0;
  let bestSpan = -1;
  let start = 0;
  for (let i = 1; i <= sorted.length; i++) {
    if (i === sorted.length || gaps[i - 1] > limit) {
      let span = 0;
      for (let k = start; k < i; k++) span += sorted[k].height;
      if (span > bestSpan) {
        bestSpan = span;
        bestStart = start;
        bestEnd = i;
      }
      start = i;
    }
  }
  return sorted.slice(bestStart, bestEnd);
}

/**
 * Does this row have something written in its ITEM cell?
 *
 * Judged on the GREY image and never on the binary one, which is the
 * whole point. A local-mean threshold has nothing to lock onto over an
 * empty part of the page, so it turns paper texture into roughly half
 * ink — on one real page the BLANK rows measured 15-20% binary ink
 * against the written rows' 12-16%, i.e. the signal ran BACKWARDS.
 * Every threshold over binary ink was reading noise.
 *
 * Grey darkness has no such failure: a pen stroke is genuinely darker
 * than the paper around it and texture is not. "Darker" is measured
 * against this page's own paper level — the 75th-percentile grey inside
 * the item column — so a dim photo and a bright one are judged alike
 * and the remaining threshold is just "how much of the cell is pen",
 * which really is comparable between pages.
 *
 * The ITEM column, not the middle ones. Every real sale has an item
 * name; nothing else on the line is as reliable (a quantity can be a
 * single stroke, a price can be left blank, a tick can be a smudge).
 * It is inset by a tenth of its width so that neither the page-edge
 * shadow nor the ruled line itself is inside the measurement.
 *
 * Measured over real pages: written rows 2.27-22.7% of the cell, blank
 * rows 0.00-0.70%. 1% sits in that gap with margin both ways, and the
 * optimum is flat — every threshold from 0.3% to 1.5% returns exactly
 * the right row count on all four pages counted by eye, which is the
 * sign that the signal is real and not a tuned constant.
 *
 * Where the item column is unreadable — a photo so dark that even its
 * blank rows read 36% — every row passes. That is the right way to
 * fail: this is allowed to drop an empty line, never a sale.
 */
function hasWrittenItem(gray: Gray, rules: number[], row: Rect): boolean {
  if (rules.length < 2) return true;
  const inset = Math.round((rules[1] - rules[0]) * 0.1);
  const x0 = rules[0] + inset;
  const x1 = rules[1] - inset;
  if (x1 - x0 < 4) return true;

  const sample: number[] = [];
  for (let y = 0; y < gray.height; y += 3)
    for (let x = x0; x < x1; x += 2) sample.push(gray.data[y * gray.width + x]);
  if (sample.length === 0) return true;
  sample.sort((a, b) => a - b);
  const paper = sample[Math.floor(sample.length * 0.75)];
  const floor = paper - 60;

  const pad = Math.max(2, Math.round(row.height * 0.12));
  let dark = 0;
  let n = 0;
  for (let y = row.y + pad; y < row.y + row.height - pad; y++) {
    const base = y * gray.width;
    for (let x = x0; x < x1; x++) {
      n++;
      if (gray.data[base + x] < floor) dark++;
    }
  }
  return n > 0 && dark > n * 0.01;
}

/**
 * Read the page as photographed; if that does not produce the
 * expected table, straighten it and read it again.
 *
 * The order matters and is not an optimisation. Straightening
 * resamples every pixel, and a page that was already square gains
 * nothing and loses a little: run unconditionally over the four
 * reference photographs it turns three of them from six columns into
 * five. So the repair is offered only to a page that demonstrably
 * needs repairing, and a page that reads correctly today reads
 * exactly the same way tomorrow.
 *
 * The second reading has to EARN its place. It is accepted only when
 * it lands closer to the expected column count, with the row count
 * breaking a tie — never merely because it is different. A
 * straightened page that reads no better is a page that did not need
 * straightening.
 */
export function findGrid(
  gray: Gray,
  opts: { expectedColumns?: number } = {},
): { grid: Grid; binary: Binary; gray: Gray } {
  const first = readGridOnce(gray, opts);
  const want = opts.expectedColumns ?? 0;
  if (!want || first.grid.columnRules.length - 1 === want) return first;

  const straightened = straightenPage(gray);
  if (!straightened) return first;
  const second = readGridOnce(straightened, opts);

  const missBefore = Math.abs(first.grid.columnRules.length - 1 - want);
  const missAfter = Math.abs(second.grid.columnRules.length - 1 - want);
  if (missAfter < missBefore) return second;
  if (missAfter === missBefore && second.grid.rows.length > first.grid.rows.length) return second;
  return first;
}

function readGridOnce(
  gray: Gray,
  opts: { expectedColumns?: number } = {},
): { grid: Grid; binary: Binary; gray: Gray } {
  const probe = binarize(gray);
  const skew = estimateSkew(probe);
  const straight = rotateGray(gray, skew);
  const bin = binarize(straight);

  const columnRules = withTableEdges(bin, findColumnRules(bin));
  // Prefer the page's own printed rules; fall back to ink valleys for a
  // page that has none. See findRuledRows for why the printed line wins.
  const extent =
    columnRules.length >= 2 ? tableVerticalExtent(bin, columnRules) : { top: 0, bottom: bin.height };
  const ruled =
    columnRules.length >= 2
      ? findRuledRows(bin, columnRules[0], columnRules[columnRules.length - 1], {
          top: extent.top,
          bottom: extent.bottom,
        })
      : null;
  let rows = ruled
    ? ruled.rows
    : columnRules.length >= 2
      ? findRows(bin, columnRules)
      : [];

  // Guard every page, but with the guard its row-finder actually needs.
  //
  // These ran only when the printed-line ladder succeeded, leaving the
  // fallback — the path taken by exactly the pages the ladder cannot read —
  // with no protection at all; a quiet day with three sales came back with
  // rows spanning the whole photograph. But the two paths fail in opposite
  // directions, so they do not want the same guard:
  //
  //   The LADDER extrapolates a pitch across the table and so invents rows
  //   on lines nobody wrote on. Its failure is empty rows, and only an ink
  //   test finds those.
  //
  //   The FALLBACK hunts ink valleys, so it never emits a row where there is
  //   no ink and needs no ink test. What it emits instead is a thin band
  //   hugging each printed rule. Its failure is short rows, and only a
  //   height test finds those.
  //
  // Giving the fallback the ink test as well is not harmless caution: it
  // deleted ten of twelve REAL rows off a sparsely-written page, because a
  // row holding a one-digit quantity and a two-digit price carries less ink
  // than the 4% threshold a densely-written page was calibrated on. A guard
  // aimed at the wrong failure mode does not sit there idle; it throws away
  // sales.
  if (columnRules.length >= 2) {
    // Clip to where the ruled columns actually run, then drop the blank
    // tail. Without the clip the pitch runs up over the diary's printed
    // calendar and invents rows above the table; without the blank drop
    // the admin is handed every unused line to the bottom of the page.
    rows = rows.filter((r) => r.y >= extent.top - 2 && r.y + r.height <= extent.bottom + 2);
    rows = dropShortRows(rows);
    rows = rows.filter((r) => hasWrittenItem(straight, columnRules, r));
    rows = keepContiguousRun(rows);
  }

  let warning: string | null = null;
  const expected = opts.expectedColumns ?? 0;
  if (columnRules.length < 3) {
    warning =
      "Couldn't find the ruled columns. Shoot the page flat, filling the frame, with the lines visible.";
  } else if (rows.length === 0) {
    warning = "Found the columns but no written rows.";
  } else if (expected && columnRules.length - 1 < expected) {
    warning = `Found ${columnRules.length - 1} columns, expected ${expected}. Check the overlay before creating anything.`;
  }

  const bounds: Rect =
    columnRules.length >= 2
      ? {
          x: columnRules[0],
          y: rows.length ? rows[0].y : 0,
          width: columnRules[columnRules.length - 1] - columnRules[0],
          height: rows.length
            ? rows[rows.length - 1].y + rows[rows.length - 1].height - rows[0].y
            : bin.height,
        }
      : { x: 0, y: 0, width: bin.width, height: bin.height };

  return {
    grid: { columnRules, rows, bounds, skewDegrees: skew, warning },
    binary: bin,
    gray: straight,
  };
}
