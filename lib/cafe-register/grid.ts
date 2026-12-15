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
  return search(bin, coarse - 0.5, coarse + 0.5, 0.1);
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
export function findGrid(
  gray: Gray,
  opts: { expectedColumns?: number } = {},
): { grid: Grid; binary: Binary; gray: Gray } {
  const probe = binarize(gray);
  const skew = estimateSkew(probe);
  const straight = rotateGray(gray, skew);
  const bin = binarize(straight);

  const columnRules = findColumnRules(bin);
  const rows = columnRules.length >= 2 ? findRows(bin, columnRules) : [];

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
