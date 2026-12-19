/**
 * Straighten a photographed register page.
 *
 * WHY THIS EXISTS
 *
 * The register is a bound diary photographed by hand. Its rules are
 * drawn straight on paper and are not straight in the photograph: the
 * page curves out of the spine, the camera is never quite square to
 * it, and a single rule lands in the image as a line that drifts
 * sideways as it descends — on a real page, by as much as eighty
 * pixels from top to bottom.
 *
 * Nothing downstream can cope with that. `findColumnRules` projects
 * ink onto straight vertical columns, so a bent rule spreads its ink
 * across every column it passes through and never accumulates enough
 * anywhere to be seen; `findRuledRows` looks for horizontal lines the
 * same way. A page can therefore be perfectly legible to a person,
 * perfectly lit, perfectly framed, and come back with one rule out of
 * seven. Rotation does not help, because the problem is not rotation.
 * Resolution does not help either, and that is worth saying plainly:
 * a sharper photograph of a bent line is still a bent line. Three
 * uploads of the same page at 720, 1013 and over 1200 pixels wide all
 * failed identically before this was understood.
 *
 * WHAT IT DOES
 *
 * Follows each rule down the page, fits a smooth curve to the path it
 * took, and resamples the image so those curves become straight. Then
 * does the same thing sideways for the printed horizontal lines,
 * because the page bends in both directions and straightening only
 * one leaves the row-finder reading welded-together rows.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It is not on the main path. `findGrid` reads the page as-is first
 * and only comes here when that does not produce the expected
 * structure. Every page that reads correctly today is untouched by
 * this file, which is the point: straightening is a repair for a
 * photograph that needs it, and a page that does not need it can only
 * be made worse by being resampled.
 */

import { binarize, type Binary, type Gray } from "./raster";

/**
 * Follow each ruled line down the page, allowing it to bend.
 *
 * At every row a run may continue to the pixel directly below or to
 * either neighbour. That costs one comparison per pixel and lets a
 * line wander as far as the page bends it, which is the whole
 * difference between seeing these rules and not seeing them.
 *
 * Breaks are bridged first: a pen line thins where another crosses it
 * and wherever the paper took less ink, and an unbridged break ends
 * the run at the first faint millimetre.
 */
function tracePaths(bin: Binary, minShare: number, drift = 1): Int32Array[] {
  const { width: w, height: h } = bin;
  const bridge = Math.max(4, Math.round(h / 400));

  const ink = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let since = bridge + 1;
    for (let y = 0; y < h; y++) {
      if (bin.data[y * w + x]) since = 0;
      else since++;
      if (since <= bridge) ink[y * w + x] = 1;
    }
  }

  const run = new Int32Array(w * h);
  const back = new Int8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = row - w;
    for (let x = 0; x < w; x++) {
      if (!ink[row + x]) continue;
      let longest = 0;
      let step = 0;
      if (y > 0) {
        const lo = x - drift < 0 ? 0 : x - drift;
        const hi = x + drift >= w ? w - 1 : x + drift;
        for (let px = lo; px <= hi; px++) {
          if (run[up + px] > longest) {
            longest = run[up + px];
            step = px - x;
          }
        }
      }
      run[row + x] = longest + 1;
      back[row + x] = step;
    }
  }

  const endBest = new Int32Array(w);
  const endY = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = run[y * w + x];
      if (v > endBest[x]) {
        endBest[x] = v;
        endY[x] = y;
      }
    }
  }

  const minLen = h * minShare;
  const minGap = Math.max(8, Math.round(w / 60));
  const picked: number[] = [];
  for (let x = 0; x < w; x++) {
    if (endBest[x] < minLen) continue;
    const last = picked[picked.length - 1];
    if (last !== undefined && x - last < minGap) {
      if (endBest[x] > endBest[last]) picked[picked.length - 1] = x;
    } else {
      picked.push(x);
    }
  }

  return picked.map((x0) => {
    const path = new Int32Array(h).fill(-1);
    let x = x0;
    let y = endY[x0];
    const len = run[y * w + x];
    for (let i = 0; i < len && y >= 0; i++) {
      path[y] = x;
      x += back[y * w + x];
      y -= 1;
    }
    return path;
  });
}

/**
 * Replace a traced path with a smooth curve fitted through it.
 *
 * This is the step that makes the whole approach safe, and leaving it
 * out does visible damage. The warp below is exact at every traced
 * line — which is what straightens the page properly — and is
 * therefore also exact about each line's JITTER. A path wanders a
 * pixel or two per row from thresholding noise and can jump outright
 * where handwriting crosses it. The warp then reproduces that jump
 * faithfully and shears a band of the page sideways, which tore the
 * item text away from its own quantity and price on the first page it
 * was tried on.
 *
 * That failure is worse than the one being fixed. A page that refuses
 * wastes somebody's time; a sheared page puts the WRONG ITEM in a
 * crop, and the crop is then saved to the learning store as a
 * confirmed example of that item. It would teach the reader wrong
 * answers permanently, with nothing on screen to show it had happened.
 *
 * A pen line drawn on paper and photographed is a smooth curve. Three
 * degrees in y describes one comfortably and cannot describe a jump at
 * all, so fitting each path keeps the straightening and discards
 * precisely the part that was doing harm.
 */
export function smoothPath(path: Int32Array, h: number, degree = 3): Int32Array {
  const ys: number[] = [];
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    if (path[y] >= 0) {
      ys.push(y);
      xs.push(path[y]);
    }
  }
  // Too short to fit without the fit simply following the noise.
  if (ys.length < degree * 4) return path;

  const n = degree + 1;
  const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const b = new Array<number>(n).fill(0);
  for (let k = 0; k < ys.length; k++) {
    // Normalised to [-1, 1] so the powers stay well conditioned.
    const t = (ys[k] / h) * 2 - 1;
    const f: number[] = [];
    for (let i = 0; i < n; i++) f.push(Math.pow(t, i));
    for (let i = 0; i < n; i++) {
      b[i] += f[i] * xs[k];
      for (let j = 0; j < n; j++) A[i][j] += f[i] * f[j];
    }
  }

  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-9) return path;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const factor = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= factor * M[c][k];
    }
  }
  const coef = M.map((r, i) => r[n] / M[i][i]);

  const out = new Int32Array(h).fill(-1);
  for (let y = ys[0]; y <= ys[ys.length - 1]; y++) {
    const t = (y / h) * 2 - 1;
    let v = 0;
    for (let i = 0; i < n; i++) v += coef[i] * Math.pow(t, i);
    out[y] = Math.round(v);
  }
  return out;
}

/**
 * Resample so the given paths become straight vertical lines.
 *
 * Each path is pinned to its own median x — the position it spends
 * most of the page near — and the space between two paths is
 * stretched linearly to match. Piecewise rather than one global
 * surface, because a page can bend one way on its left and the other
 * way on its right: on the page that prompted this, three rules drift
 * right by 37, 47 and 81 pixels while the other two drift LEFT by 16
 * and 24. No single shift-and-scale can undo that, and a smooth
 * polynomial fitted across the whole width leaves fifteen to twenty
 * pixels of bend behind — enough that the columns still are not
 * found, which is the only reason any of this is being done.
 *
 * Nearest neighbour, not bilinear: interpolation averages a pen
 * stroke with the paper beside it, and the ink tests downstream
 * compare against a fixed darkness, so a blended stroke stops
 * counting as written.
 */
function straightenAxis(gray: Gray, rawPaths: Int32Array[]): Gray | null {
  const { width: w, height: h } = gray;
  // Two lines can only describe a shift and a scale; the bends worth
  // correcting need more than that to be distinguishable from one.
  if (rawPaths.length < 3) return null;

  const paths = rawPaths.map((p) => smoothPath(p, h));
  const refs = paths.map((p) => {
    const xs: number[] = [];
    for (let y = 0; y < h; y++) if (p[y] >= 0) xs.push(p[y]);
    xs.sort((a, b) => a - b);
    return xs.length ? xs[Math.floor(xs.length / 2)] : -1;
  });

  const out = new Uint8Array(w * h);
  let lastObs: number[] = [];
  let lastRef: number[] = [];
  for (let y = 0; y < h; y++) {
    const obs: number[] = [];
    const ref: number[] = [];
    for (let i = 0; i < paths.length; i++) {
      if (paths[i][y] >= 0 && refs[i] >= 0) {
        obs.push(paths[i][y]);
        ref.push(refs[i]);
      }
    }
    let o = obs;
    let r = ref;
    // Above the top of the rules and below their feet there is nothing
    // to measure, so those bands keep the nearest row's correction
    // rather than inventing one.
    if (o.length < 2) {
      o = lastObs;
      r = lastRef;
    } else {
      lastObs = o;
      lastRef = r;
    }

    for (let X = 0; X < w; X++) {
      let src: number;
      if (o.length < 2) {
        src = X;
      } else if (X <= r[0]) {
        // Outside the outermost rule, SHIFT rather than stretch.
        // Carrying the neighbouring segment's slope outwards magnifies
        // it across the whole margin and walks the table's own border
        // off the edge of the frame — and the border is exactly what
        // the outer columns are cut from.
        src = o[0] + (X - r[0]);
      } else if (X >= r[r.length - 1]) {
        src = o[o.length - 1] + (X - r[r.length - 1]);
      } else {
        let i = 0;
        while (i < r.length - 2 && X > r[i + 1]) i++;
        src = o[i] + ((X - r[i]) * (o[i + 1] - o[i])) / (r[i + 1] - r[i]);
      }
      const s = Math.round(src);
      out[y * w + X] = s >= 0 && s < w ? gray.data[y * w + s] : 255;
    }
  }
  return { data: out, width: w, height: h };
}

function transpose(g: Gray): Gray {
  const out = new Uint8Array(g.width * g.height);
  for (let y = 0; y < g.height; y++) {
    const row = y * g.width;
    for (let x = 0; x < g.width; x++) out[x * g.height + y] = g.data[row + x];
  }
  return { data: out, width: g.height, height: g.width };
}

/**
 * Straighten both axes. Returns null when there is nothing it can do,
 * which the caller should read as "use the page as photographed".
 *
 * The horizontal pass demands a longer line than the vertical one
 * (60% of the width against 35% of the height). The page's printed
 * row lines genuinely do span nearly the whole table, while the
 * things that could be mistaken for them — a struck-out row, a line
 * of handwriting — do not. Asking for the same share in both
 * directions let a strikethrough act as a row rule and drag the band
 * around it.
 */
export function straightenPage(gray: Gray): Gray | null {
  const columns = straightenAxis(gray, tracePaths(binarize(gray), 0.35));
  if (!columns) return null;
  const sideways = transpose(columns);
  const rows = straightenAxis(sideways, tracePaths(binarize(sideways), 0.6));
  return rows ? transpose(rows) : columns;
}
