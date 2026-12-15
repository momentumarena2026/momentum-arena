/**
 * Recognising a handwritten cell by comparing it to cells a human has
 * already labelled.
 *
 * ── Why nearest-neighbour and not a network ──────────────────────────
 *
 * The vocabulary is closed and tiny: forty menu items, sixteen prices,
 * quantities that are almost always 1 or 2. The dataset is also tiny,
 * and will stay tiny — a busy day is thirty rows. A convolutional net
 * wants hundreds of examples per class before it beats guessing; k-NN
 * over a decent descriptor is useful at five, which is one page.
 *
 * It also has three properties that matter more here than accuracy:
 *
 *  1. It learns the instant a row is confirmed. There is no training
 *     step, no model file, no retraining job, nothing to deploy. The
 *     admin correcting a row IS the update.
 *  2. It is explainable. "This looked like the three cells you labelled
 *     Lays Chips" is something a human can check. A logit is not.
 *  3. It fails by abstaining. With no near neighbour it returns null and
 *     the admin picks — the same contract the text matcher already has,
 *     and the reason this is safe to put in front of real money.
 *
 * ── Why the descriptor is shape, not letters ─────────────────────────
 *
 * No attempt is made to read characters. The register is written by a
 * handful of people in a shorthand they share — "W.B (F)", "Thumps 1L"
 * — and the same hand writes the same token almost identically every
 * time. Matching the whole cell's shape against previous instances of
 * that token is both easier and more accurate than segmenting letters
 * and recognising them, because it never has to decide where a letter
 * ends.
 */

import { inkBounds, resampleToGrid, type Binary } from "./raster";
import { cropBinary } from "./raster";

/**
 * Bump when the descriptor changes in any way — layout, size, order.
 *
 * Stored samples carry the version they were computed under and are
 * ignored by a reader on a different one. Without this, changing the
 * grid from 12×6 to 16×8 would silently compare new vectors against old
 * ones of a different length and meaning, and the matcher would get
 * quietly, inexplicably worse rather than loudly resetting to "I have
 * nothing to compare against", which is the honest state after such a
 * change.
 */
export const SIGNATURE_VERSION = 1;

const GRID_COLS = 12;
const GRID_ROWS = 6;
const COL_PROFILE = 16;
const ROW_PROFILE = 8;

/** Length of the `v` vector. Asserted in tests so a change to any of
 *  the constants above without a version bump is caught. */
export const SIGNATURE_LENGTH = GRID_COLS * GRID_ROWS + COL_PROFILE + ROW_PROFILE;

export type Signature = {
  version: number;
  /** The shape vector. All values 0..1. */
  v: number[];
  /** Width over height of the ink box. Strongly discriminative: "W.B"
   *  and "Plain Maggie (P)" differ here before any pixel is compared. */
  aspect: number;
  /** Share of the ink box that is ink. Separates a dense scrawl from
   *  an airy one written by a different hand. */
  density: number;
  /** Blobs separated by clear vertical gaps — roughly the word count. */
  words: number;
};

export type LabelledSample = {
  /** What a human said this cell was. An item id, a price, a quantity. */
  label: string;
  signature: Signature;
};

export type Classification = {
  label: string | null;
  /** 0..1. The share of neighbour weight that went to the winner. */
  confidence: number;
  /** Distance to the single closest sample, for display and debugging. */
  nearest: number;
  /** The label that came second, when there was one. */
  runnerUp: string | null;
  /** How many samples were in scope after any label filter. */
  pool: number;
};

/**
 * Describe a binary cell crop.
 *
 * Returns null for a cell with no ink, which is a real and common
 * answer — most Cash columns are empty — and must not be confused with
 * a cell whose shape happens to be all zeroes.
 */
export function computeSignature(cell: Binary): Signature | null {
  // Two ink pixels in a row to count, so dust and JPEG ringing do not
  // define the box. See inkBounds.
  const box = inkBounds(cell, 2);
  if (!box || box.width < 2 || box.height < 2) return null;

  const trimmed = cropBinary(cell, box);
  const grid = resampleToGrid(trimmed, GRID_COLS, GRID_ROWS);
  const cols = resampleToGrid(trimmed, COL_PROFILE, 1);
  const rows = resampleToGrid(trimmed, 1, ROW_PROFILE);

  const v = new Array<number>(SIGNATURE_LENGTH);
  let k = 0;
  for (let i = 0; i < grid.length; i++) v[k++] = round3(grid[i]);
  for (let i = 0; i < cols.length; i++) v[k++] = round3(cols[i]);
  for (let i = 0; i < rows.length; i++) v[k++] = round3(rows[i]);

  let ink = 0;
  for (let i = 0; i < trimmed.data.length; i++) ink += trimmed.data[i];

  return {
    version: SIGNATURE_VERSION,
    v,
    aspect: round3(box.width / box.height),
    density: round3(ink / (box.width * box.height)),
    words: countWords(trimmed),
  };
}

/**
 * Blobs separated by a gap wider than a letter space.
 *
 * The gap threshold scales with the writing's height rather than being
 * a pixel count, because the same hand photographed closer produces the
 * same word with wider gaps. A fifth of the x-height is roughly where
 * the space between words sits and the space between letters does not.
 */
function countWords(trimmed: Binary): number {
  const gapLimit = Math.max(2, Math.round(trimmed.height * 0.2));
  let words = 0;
  let gap = gapLimit + 1;
  for (let x = 0; x < trimmed.width; x++) {
    let hasInk = false;
    for (let y = 0; y < trimmed.height; y++) {
      if (trimmed.data[y * trimmed.width + x]) {
        hasInk = true;
        break;
      }
    }
    if (hasInk) {
      if (gap >= gapLimit) words++;
      gap = 0;
    } else {
      gap++;
    }
  }
  return words;
}

/**
 * How unlike two cells are. Zero is identical; bigger is worse.
 *
 * The shape vector does most of the work. Aspect is compared in log
 * space so that twice-as-wide costs the same whichever way round the
 * pair is, and it is weighted heavily because it is the most reliable
 * thing about a handwritten token — the length of what you wrote
 * survives bad lighting, a shaky hand and a cheap camera.
 *
 * Word count is a soft penalty rather than a hard gate: the gap between
 * "W" and "B" in "W.B" lands either side of the threshold depending on
 * how fast it was written, so refusing to compare across a difference
 * of one would throw away good matches.
 */
export function signatureDistance(a: Signature, b: Signature): number {
  if (a.version !== b.version || a.v.length !== b.v.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.v.length; i++) {
    const d = a.v[i] - b.v[i];
    sum += d * d;
  }
  const shape = Math.sqrt(sum / a.v.length);

  const aspectA = Math.max(0.05, a.aspect);
  const aspectB = Math.max(0.05, b.aspect);
  const aspect = Math.abs(Math.log(aspectA / aspectB));

  const words = Math.abs(a.words - b.words);
  const density = Math.abs(a.density - b.density);

  return shape + aspect * 0.45 + words * 0.08 + density * 0.2;
}

/**
 * The strictest distance that still counts as a match.
 *
 * Tuned to be conservative on purpose. Past this the matcher abstains,
 * the admin picks from a dropdown, and the cell becomes a new labelled
 * sample — which is a good outcome. A wrong confident match is not: it
 * creates an order for the wrong item, and it poisons the sample set
 * with a mislabelled example that makes the next one more likely.
 */
export const MAX_MATCH_DISTANCE = 0.42;

/** Below this share of neighbour weight, the neighbours disagree enough
 *  that the honest answer is "ask". */
export const MIN_CONFIDENCE = 0.6;

/**
 * How much nearer the winner must be than the best RIVAL label.
 *
 * A second gate beside MIN_CONFIDENCE, because the two catch different
 * failures and neither covers the other:
 *
 *  - Confidence asks whether the top-k vote AGREED. It catches a split
 *    vote, and it is the stricter of the two when only a couple of
 *    labels are within range at all.
 *  - The margin asks whether the runner-up was nearly as good an
 *    explanation. That is invisible to confidence once the winner has
 *    several samples: a 4-to-1 vote reads as 0.8 confident even when
 *    the single rival sits a hundredth of a unit behind the winner.
 *
 * Added after measuring, not after reasoning. A probe that varied the
 * handwriting itself — rather than the lighting or the position, which
 * the descriptor already shrugs off — had the matcher returning WRONG
 * items on up to a quarter of rows. Adding this took that to zero at
 * every variation level tried, at the cost of abstaining more often on
 * handwriting it has seen only once or twice.
 *
 * That is the right trade here and it is not close. Abstaining costs a
 * dropdown the admin was going to read anyway. Being wrong costs an
 * order for an item nobody bought AND a mislabelled sample that makes
 * the next row more likely to repeat the mistake.
 *
 * The required gap scales with the winner's own distance, because at
 * 0.1 a gap of 0.05 is decisive and at 0.35 it is noise. The absolute
 * floor keeps a near-exact match from being refused over rounding.
 */
export const MIN_MARGIN_RATIO = 0.25;

/**
 * Classify a cell against labelled samples.
 *
 * `allowedLabels`, when given, restricts the vote — this is how the
 * price column constrains the item column. Narrowing the pool to the
 * two or three items that cost what the page says costs nothing and
 * removes whole families of error: it is not possible to return
 * "Cheese Burger" for a ₹20 line, however much the writing resembles
 * it.
 */
export function classify(
  sig: Signature,
  samples: LabelledSample[],
  opts: { allowedLabels?: ReadonlySet<string>; k?: number } = {},
): Classification {
  const k = opts.k ?? 5;
  const pool = opts.allowedLabels
    ? samples.filter((s) => opts.allowedLabels!.has(s.label))
    : samples;

  const empty: Classification = {
    label: null,
    confidence: 0,
    nearest: Infinity,
    runnerUp: null,
    pool: pool.length,
  };
  if (pool.length === 0) return empty;

  const scored = pool
    .map((s) => ({ label: s.label, d: signatureDistance(sig, s.signature) }))
    .filter((s) => Number.isFinite(s.d))
    .sort((a, b) => a.d - b.d);
  if (scored.length === 0) return empty;

  const nearest = scored[0].d;
  if (nearest > MAX_MATCH_DISTANCE) {
    return { ...empty, nearest, label: null };
  }

  // Weight by inverse distance so a very close neighbour outvotes
  // several mediocre ones. The epsilon stops an exact duplicate — which
  // happens, the same page uploaded twice — from dividing by zero and
  // taking the whole vote regardless of what else is there.
  const weights = new Map<string, number>();
  for (const s of scored.slice(0, k)) {
    weights.set(s.label, (weights.get(s.label) ?? 0) + 1 / (s.d + 0.02));
  }
  const ranked = [...weights.entries()].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((acc, [, w]) => acc + w, 0);
  const confidence = total > 0 ? ranked[0][1] / total : 0;
  const winner = ranked[0][0];

  // The margin, measured on the full scored list rather than the top k:
  // the rival might be the (k+1)th neighbour and still be the reason to
  // doubt the answer. Looking only inside the vote would hide it.
  const rival = scored.find((entry) => entry.label !== winner);
  const margin = rival ? rival.d - nearest : Infinity;
  const decisive = margin >= Math.max(0.02, nearest * MIN_MARGIN_RATIO);

  return {
    label: confidence >= MIN_CONFIDENCE && decisive ? winner : null,
    confidence: round3(confidence),
    nearest: round3(nearest),
    runnerUp: ranked[1]?.[0] ?? rival?.label ?? null,
    pool: pool.length,
  };
}

/** Compact storage form. Kept as plain JSON rather than a binary blob
 *  so a sample can be read and reasoned about in a database client when
 *  something goes wrong. */
export function serializeSignature(sig: Signature): string {
  return JSON.stringify([sig.version, sig.aspect, sig.density, sig.words, sig.v]);
}

export function deserializeSignature(raw: string): Signature | null {
  try {
    const p = JSON.parse(raw);
    if (!Array.isArray(p) || p.length !== 5 || !Array.isArray(p[4])) return null;
    const [version, aspect, density, words, v] = p as [
      number,
      number,
      number,
      number,
      number[],
    ];
    if (typeof version !== "number" || v.some((n) => typeof n !== "number")) return null;
    return { version, aspect, density, words, v };
  } catch {
    return null;
  }
}

function round3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}
