/**
 * Pixel primitives for reading a photographed register page.
 *
 * Everything here is PURE and works on a plain greyscale buffer, with no
 * sharp, no canvas and no DOM. That is deliberate: the decoder differs
 * between the server (sharp) and a test (a buffer we draw by hand), and
 * the moment the algorithm depends on either one it stops being
 * testable. `read.ts` owns the one call to sharp; nothing below knows
 * what produced the pixels.
 *
 * ── Why in-house at all ──────────────────────────────────────────────
 *
 * The register's hardest column is not the handwriting, it is the price,
 * and the price is the only column that can be read with certainty. The
 * menu has FOUR items whose names are identical at different prices —
 * Sprite at ₹20, ₹50 and ₹85; Thums Up the same; Fanta at two; Water
 * bottle at two — so no amount of handwriting accuracy distinguishes a
 * can from a bottle. The written price does. That is why this pipeline
 * extracts geometry and leaves recognition to a human-fed matcher,
 * rather than trying to be clever about letters.
 */

/** A greyscale image. 0 is black, 255 is white, row-major, no padding. */
export type Gray = {
  data: Uint8Array;
  width: number;
  height: number;
};

/** A binary image. 1 is INK, 0 is paper — the opposite of the grey
 *  convention above, because every operation below counts ink. */
export type Binary = {
  data: Uint8Array;
  width: number;
  height: number;
};

export type Rect = { x: number; y: number; width: number; height: number };

export function grayAt(img: Gray, x: number, y: number): number {
  return img.data[y * img.width + x];
}

export function inkAt(img: Binary, x: number, y: number): number {
  return img.data[y * img.width + x];
}

/**
 * Adaptive (local-mean) threshold.
 *
 * A global threshold is useless on a phone photo of a page: one corner
 * sits in the shadow of the hand holding the phone and goes entirely
 * black, taking a third of the rows with it. Comparing each pixel to the
 * mean of its own neighbourhood removes the lighting gradient, which is
 * the whole problem — the ink is darker than the paper BESIDE it, even
 * where that paper is in shade.
 *
 * `radius` is in pixels and should be comfortably larger than a stroke
 * is thick, or the middle of a thick pen line reads as its own local
 * background and hollows out. `bias` is how much darker than local mean
 * a pixel must be before it counts as ink; it keeps paper grain from
 * firing on a blank cell, where the local mean is the paper itself.
 *
 * Implemented over an integral image so the window cost does not grow
 * with the radius — a 1200px scan with a 20px radius is otherwise tens
 * of millions of adds, which is real time inside a serverless function.
 */
export function binarize(
  img: Gray,
  opts: { radius?: number; bias?: number } = {},
): Binary {
  const { width: w, height: h } = img;
  const radius = Math.max(1, Math.round(opts.radius ?? Math.max(8, Math.round(w / 60))));
  const bias = opts.bias ?? 12;

  // Integral image in Float64 — a 1200×1600 page of mid-grey sums to
  // about 2.4e8, still exact in a double but well past a Uint32's
  // comfort if the image grows, and the cost of the wider type here is
  // nothing next to being wrong on a large scan.
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += img.data[y * w + x];
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }

  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const mean = sum / area;
      out[y * w + x] = img.data[y * w + x] + bias < mean ? 1 : 0;
    }
  }
  return { data: out, width: w, height: h };
}

/** Ink pixels per column, over a band of rows. The basis of column-rule
 *  detection and of the left-to-right profile in a signature. */
export function columnInk(img: Binary, rect?: Rect): Int32Array {
  const r = clampRect(img, rect);
  const out = new Int32Array(r.width);
  for (let y = r.y; y < r.y + r.height; y++) {
    const row = y * img.width;
    for (let x = 0; x < r.width; x++) {
      out[x] += img.data[row + r.x + x];
    }
  }
  return out;
}

/** Ink pixels per row, over a band of columns. */
export function rowInk(img: Binary, rect?: Rect): Int32Array {
  const r = clampRect(img, rect);
  const out = new Int32Array(r.height);
  for (let y = 0; y < r.height; y++) {
    const row = (r.y + y) * img.width;
    let n = 0;
    for (let x = r.x; x < r.x + r.width; x++) n += img.data[row + x];
    out[y] = n;
  }
  return out;
}

/** Share of a rectangle that is ink, 0..1. Tick detection is this and
 *  nothing else: a pen mark in an otherwise empty cell is a step change
 *  in density, not a shape worth recognising. */
export function inkDensity(img: Binary, rect: Rect): number {
  const r = clampRect(img, rect);
  if (r.width <= 0 || r.height <= 0) return 0;
  let n = 0;
  for (let y = r.y; y < r.y + r.height; y++) {
    const row = y * img.width;
    for (let x = r.x; x < r.x + r.width; x++) n += img.data[row + x];
  }
  return n / (r.width * r.height);
}

/**
 * Is there a deliberate pen mark in this rectangle?
 *
 * Density alone is the obvious test and it is wrong, which a test
 * caught: a tick is a fixed-size gesture, so the SAME mark in a tall
 * Cash column scores a third of what it scores in a short one, and a
 * single threshold either misses real ticks in big cells or fires on
 * paper grain in small ones.
 *
 * Two conditions instead, both scale-free. There must be enough ink to
 * be a stroke rather than dust, and that ink must SPAN enough of the
 * cell to be a gesture rather than a speck — a tick is drawn across a
 * fair part of the box it is in, whatever size that box is. Both must
 * hold, so a long smudge of dust down one edge does not count and
 * neither does a dense blot the size of a full stop.
 */
/**
 * How much ink a cell's mark carries, or 0 when it holds no mark.
 *
 * Exists so two tick columns can be COMPARED rather than merely asked
 * a yes/no question each. A tick drawn with a flourish spills over the
 * rule into the next column, which then answers "yes" as well, and two
 * yesses look like a contradiction when one is three times the other.
 */
export function markStrength(
  img: Binary,
  rect: Rect,
  opts: { minSpan?: number; minPixels?: number } = {},
): number {
  if (!hasMark(img, rect, opts)) return 0;
  const r = clampRect(img, rect);
  let ink = 0;
  for (let y = r.y; y < r.y + r.height; y++) {
    const base = y * img.width;
    for (let x = r.x; x < r.x + r.width; x++) if (img.data[base + x]) ink++;
  }
  return ink;
}

export function hasMark(
  img: Binary,
  rect: Rect,
  opts: { minSpan?: number; minPixels?: number } = {},
): boolean {
  const r = clampRect(img, rect);
  if (r.width <= 0 || r.height <= 0) return false;
  const crop = cropBinary(img, r);
  const box = inkBounds(crop, 2);
  if (!box) return false;

  let ink = 0;
  for (let i = 0; i < crop.data.length; i++) ink += crop.data[i];

  // A tick is a two-dimensional stroke, so its ink scales with the
  // SQUARE of the writing's size, not with the row height alone.
  //
  // At 0.4x the row height this bar was about twelve pixels, which on a
  // real page is satisfied by almost any smudge. The diary's printed
  // rule bleeding a few pixels into the Cash column cleared it on four
  // rows, each of those rows then had "both" columns ticked, and
  // read.ts — correctly — reported no payment method at all rather than
  // guessing. Measured on the first real page: a genuine tick is
  // 280-430 ink pixels at a row height of 29, while the worst spurious
  // mark is 57. 2.5x the row height puts the bar at 72, clear of the
  // noise and well under the faintest real tick.
  const minPixels = opts.minPixels ?? Math.max(8, Math.round(r.height * 2.5));
  if (ink < minPixels) return false;

  // Measured against the ROW HEIGHT, not the cell's area or its
  // narrower side. Row height is the scale of the handwriting, and it
  // is the same for every column on the page; column WIDTH varies a
  // lot — Cash is narrow, Item is wide — so anything referenced to the
  // cell's width judges the identical pen mark differently depending on
  // which column it sits in. That is exactly the bug a density
  // threshold has, and referencing the shorter side only half-fixes it.
  const span = Math.hypot(box.width, box.height);
  return span >= r.height * (opts.minSpan ?? 0.3);
}

export function cropBinary(img: Binary, rect: Rect): Binary {
  const r = clampRect(img, rect);
  const out = new Uint8Array(Math.max(0, r.width * r.height));
  for (let y = 0; y < r.height; y++) {
    const src = (r.y + y) * img.width + r.x;
    out.set(img.data.subarray(src, src + r.width), y * r.width);
  }
  return { data: out, width: r.width, height: r.height };
}

export function cropGray(img: Gray, rect: Rect): Gray {
  const r = clampRect(img, rect);
  const out = new Uint8Array(Math.max(0, r.width * r.height));
  for (let y = 0; y < r.height; y++) {
    const src = (r.y + y) * img.width + r.x;
    out.set(img.data.subarray(src, src + r.width), y * r.width);
  }
  return { data: out, width: r.width, height: r.height };
}

/**
 * The tight box around the ink in an image, or null if there is none.
 *
 * Every signature is computed on the trimmed box rather than the cell,
 * because where in its cell someone started writing is not information
 * about what they wrote. Two pages of the same word, one written
 * cramped against the rule and one centred, must produce the same
 * descriptor or the matcher learns handwriting position instead of
 * handwriting.
 */
export function inkBounds(img: Binary, minRun = 1): Rect | null {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < img.height; y++) {
    const row = y * img.width;
    let run = 0;
    for (let x = 0; x < img.width; x++) {
      if (img.data[row + x]) {
        run++;
        // A lone speck of sensor noise should not define the bounding
        // box — it would pad every signature with empty space and push
        // the real writing into a corner of the grid. Requiring a short
        // run of ink costs nothing on a real stroke.
        if (run >= minRun) {
          const sx = x - run + 1;
          if (sx < minX) minX = sx;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      } else {
        run = 0;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Resample a binary image to an exact size, by area-averaging.
 *
 * Nearest-neighbour would be faster and is wrong here: a one-pixel pen
 * stroke lands on or misses a sample point depending on where the
 * writer's hand was, so the same word gives different descriptors on
 * two photographs. Averaging the source pixels that fall inside each
 * destination cell turns stroke position into stroke WEIGHT, which is
 * stable. The result is therefore grey (0..1 coverage), not binary.
 */
export function resampleToGrid(img: Binary, cols: number, rows: number): Float64Array {
  const out = new Float64Array(cols * rows);
  if (img.width === 0 || img.height === 0) return out;
  for (let ry = 0; ry < rows; ry++) {
    const sy0 = Math.floor((ry * img.height) / rows);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ry + 1) * img.height) / rows));
    for (let rx = 0; rx < cols; rx++) {
      const sx0 = Math.floor((rx * img.width) / cols);
      const sx1 = Math.max(sx0 + 1, Math.floor(((rx + 1) * img.width) / cols));
      let n = 0;
      let total = 0;
      for (let y = sy0; y < sy1 && y < img.height; y++) {
        const row = y * img.width;
        for (let x = sx0; x < sx1 && x < img.width; x++) {
          n += img.data[row + x];
          total++;
        }
      }
      out[ry * cols + rx] = total ? n / total : 0;
    }
  }
  return out;
}

function clampRect(img: { width: number; height: number }, rect?: Rect): Rect {
  if (!rect) return { x: 0, y: 0, width: img.width, height: img.height };
  const x = Math.max(0, Math.min(img.width, Math.round(rect.x)));
  const y = Math.max(0, Math.min(img.height, Math.round(rect.y)));
  const width = Math.max(0, Math.min(img.width - x, Math.round(rect.width)));
  const height = Math.max(0, Math.min(img.height - y, Math.round(rect.height)));
  return { x, y, width, height };
}

export { clampRect };
