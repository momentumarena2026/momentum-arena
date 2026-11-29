/**
 * Render the December Night Slam artwork — web banner, app banner and
 * the Instagram square — from the campaign constants.
 *
 * ── WHY A SCRIPT AND NOT A DESIGN FILE ───────────────────────────────
 * Every number on this artwork is a promise the counter has to honour.
 * Importing `lib/december-2026.ts` means the poster cannot quote a
 * rate the coupon does not give: change the constant and re-run, and
 * the artwork follows. A hand-made PNG goes stale silently, and the
 * first time anybody notices is when a customer is holding it at the
 * desk.
 *
 * Writes HTML to a temp dir, screenshots it with headless Chrome at
 * exact pixel sizes, then converts to webp for the two banners (the
 * app downloads them over mobile data) and keeps PNG for Instagram.
 *
 *   npx tsx scripts/render-december-creative.ts
 *   npx tsx scripts/render-december-creative.ts --out /some/dir
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  DECEMBER_CODE,
  DECEMBER_MIN_CONSECUTIVE,
  DECEMBER_MIN_SAVING,
  DECEMBER_NIGHT_FROM_HOUR,
  DECEMBER_NIGHT_RATE,
  DECEMBER_NIGHT_TO_HOUR,
  DECEMBER_PEAK_RATE,
  hourLabel,
} from "../lib/december-2026";

const CHROME =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const outFlag = process.argv.indexOf("--out");
const OVERRIDE = outFlag !== -1 ? process.argv[outFlag + 1] : null;
const SERVED_DIR = OVERRIDE ?? join(process.cwd(), "public", "promo");
const DELIVERABLE_DIR = OVERRIDE ?? process.cwd();
const TMP = join(process.cwd(), ".creative-tmp");

/** Brand marks, inlined so the render needs no server. */
function dataUri(relPath: string, mime: string): string {
  const p = join(process.cwd(), relPath);
  if (!existsSync(p)) return "";
  return `data:${mime};base64,${readFileSync(p).toString("base64")}`;
}

const LOGO = dataUri("public/icon.png", "image/png");

const NIGHT_BAND = `${hourLabel(DECEMBER_NIGHT_FROM_HOUR)} – ${hourLabel(
  DECEMBER_NIGHT_TO_HOUR,
)}`;

type Variant = {
  name: string;
  width: number;
  height: number;
  /** "wide" = 3:1 banner, "square" = 1080 Instagram post. */
  shape: "wide" | "square";
  webp: boolean;
  /** "served" = public/promo, fetched by the site and the app.
   *  "deliverable" = repo root, a file the venue posts by hand. The
   *  square must NOT sit in public/: it is a third of a megabyte that
   *  nothing on the site requests. */
  dest: "served" | "deliverable";
};

const VARIANTS: Variant[] = [
  { name: "december-night-slam-web", width: 1500, height: 500, shape: "wide", webp: true, dest: "served" },
  { name: "december-night-slam-app", width: 1080, height: 360, shape: "wide", webp: true, dest: "served" },
  {
    name: "Momentum-Arena-December-Offer",
    width: 1080,
    height: 1080,
    shape: "square",
    webp: false,
    dest: "deliverable",
  },
];

function html(v: Variant): string {
  const square = v.shape === "square";
  // A 3:1 banner and a 1:1 post are DIFFERENT COMPOSITIONS, not one
  // layout scaled. The first draft scaled a single stack and the
  // banner put everything in its left quarter with two-thirds empty.
  // So: the banner is two columns (identity left, price right), the
  // post is one stack. `k` scales the banner between its two sizes,
  // which ARE the same composition.
  const k = v.width / 1500;
  const px = (n: number) => `${(square ? n : n * k).toFixed(2)}px`;

  const shared = `
  *{margin:0;padding:0;box-sizing:border-box}
  :root{
    --ink:#05070A; --green:#009D4C; --green-lit:#22C373;
    --amber:#FFC93C; --cool:#8FA3AE; --cream:#FFF6E8;
  }
  html,body{width:${v.width}px;height:${v.height}px;overflow:hidden}
  body{background:var(--ink);font-family:"Barlow Condensed",sans-serif;
       position:relative;-webkit-font-smoothing:antialiased}
  .sky{position:absolute;inset:0;
    background:radial-gradient(120% 95% at 50% -18%, #13344A 0%, #0A1824 44%, #05070A 80%)}
  /* Floodlight throw. Two cones, different angles, so the light has a
     direction instead of being a symmetric glow. */
  .beam{position:absolute;filter:blur(${px(24)});pointer-events:none}
  .turf{position:absolute;left:0;right:0;bottom:0;
    background:linear-gradient(0deg, rgba(0,157,76,.34) 0%, rgba(0,157,76,.08) 58%, rgba(0,0,0,0) 100%)}
  /* Mown stripes, barely there — a suggestion of lit grass that must
     never compete with the type above it. */
  .turf:after{content:"";position:absolute;inset:0;
    background:repeating-linear-gradient(90deg, rgba(255,255,255,.030) 0 ${px(46)},
      rgba(0,0,0,0) ${px(46)} ${px(92)})}
  .brandrow{display:flex;align-items:center;gap:${px(13)}}
  .brandrow img{height:${px(square ? 58 : 46)};width:auto;display:block}
  .brand{font-family:"Michroma",sans-serif;font-size:${px(square ? 21 : 17)};
    letter-spacing:.13em;color:var(--cream);
    -webkit-text-stroke:${px(0.4)} var(--cream);paint-order:stroke fill}
  .head{font-family:"Anton",sans-serif;text-transform:uppercase;line-height:.84;
    color:var(--cream);letter-spacing:.004em}
  .head em{font-style:normal;color:var(--green-lit)}
  .price{font-family:"Anton",sans-serif;color:var(--amber);line-height:.78;
    letter-spacing:-.015em}
  .was{font-weight:600;color:var(--cool);text-decoration:line-through}
  .cond{display:inline-flex;align-items:center;background:var(--green);
    color:#04120A;font-weight:700;text-transform:uppercase;letter-spacing:.085em;
    border-radius:${px(8)}}
  .meta{display:flex;align-items:center;font-weight:600;text-transform:uppercase;
    letter-spacing:.13em;color:var(--cream)}
  .meta .dot{color:var(--green-lit)}
  .meta .band{color:var(--cool)}
  .foot{font-weight:600;text-transform:uppercase;letter-spacing:.16em;color:var(--cool)}
  .foot b{color:var(--cream);font-weight:700}
  `;

  const priceBlock = (big: number, cur: number, per: number, was: number) => `
    <div style="display:flex;align-items:flex-end;gap:${px(14)}">
      <div class="price" style="font-size:${px(big)}">
        <span style="font-size:${px(cur)};vertical-align:${px(big * 0.17)}">₹</span>${DECEMBER_NIGHT_RATE}
      </div>
      <div style="font-weight:700;text-transform:uppercase;font-size:${px(per)};
                  letter-spacing:.14em;color:var(--cream);padding-bottom:${px(per * 0.46)}">
        per hour
      </div>
      <div class="was" style="font-size:${px(was)};padding-bottom:${px(was * 0.56)}">₹${DECEMBER_PEAK_RATE}</div>
    </div>`;

  // ── 3:1 BANNER — two columns ────────────────────────────────────
  const wide = `
  .beam.a{top:${px(-120)};left:${px(-140)};width:${px(880)};height:${px(900)};
    transform:rotate(-14deg);
    background:linear-gradient(168deg, rgba(255,255,255,.16) 0%, rgba(120,200,255,.06) 40%, rgba(0,0,0,0) 74%)}
  .beam.b{top:${px(-170)};left:${px(700)};width:${px(900)};height:${px(950)};
    transform:rotate(13deg);
    background:linear-gradient(192deg, rgba(34,195,115,.17) 0%, rgba(0,157,76,.05) 46%, rgba(0,0,0,0) 78%)}
  .turf{height:${px(140)}}
  .wrap{position:relative;height:100%;padding:${px(44)} ${px(62)};
    display:grid;grid-template-columns:1fr auto;column-gap:${px(48)};align-items:center}
  .left{display:flex;flex-direction:column;height:100%;justify-content:space-between}
  .head{font-size:${px(78)}}
  .meta{gap:${px(13)};font-size:${px(19)}}
  .foot{display:flex;gap:${px(10)};font-size:${px(16)}}
  /* The right column carries the number and the rule that earns it.
     Right-aligned so the two columns read as one line, not two
     posters side by side. */
  .right{display:flex;flex-direction:column;align-items:flex-end;gap:${px(14)};
    border-left:${px(1.5)} solid rgba(255,246,232,.14);padding-left:${px(48)}}
  .dates{font-weight:700;font-size:${px(18)};letter-spacing:.22em;
    color:var(--green-lit);text-transform:uppercase}
  .cond{font-size:${px(21)};padding:${px(9)} ${px(17)}}
  `;

  // ── 1:1 POST — one stack ────────────────────────────────────────
  const sq = `
  .beam.a{top:${px(-200)};left:${px(-240)};width:${px(1000)};height:${px(1250)};
    transform:rotate(-11deg);
    background:linear-gradient(168deg, rgba(255,255,255,.17) 0%, rgba(120,200,255,.06) 40%, rgba(0,0,0,0) 72%)}
  .beam.b{top:${px(-240)};right:${px(-260)};width:${px(1000)};height:${px(1300)};
    transform:rotate(12deg);
    background:linear-gradient(192deg, rgba(34,195,115,.18) 0%, rgba(0,157,76,.05) 46%, rgba(0,0,0,0) 76%)}
  .turf{height:${px(300)}}
  .wrap{position:relative;height:100%;padding:${px(74)} ${px(78)};
    display:flex;flex-direction:column}
  /* Reserve the badge's corner so the brand row can never run under
     it — the first draft put the date line straight through it. */
  .brandrow{padding-right:${px(210)}}
  .head{font-size:${px(116)};margin-top:${px(44)}}
  .meta{gap:${px(16)};font-size:${px(27)};margin-top:${px(26)}}
  .cond{font-size:${px(31)};padding:${px(14)} ${px(26)};align-self:flex-start;
    margin-top:${px(28)}}
  /* The dates were a 19px line lost in the corner. At this size they
     are the second thing read after the number, and they fill the
     hole the first draft left between the offer and the footer. */
  .datestrip{margin-top:auto;display:flex;align-items:baseline;gap:${px(18)};
    border-top:${px(2)} solid rgba(255,246,232,.16);padding-top:${px(30)}}
  .datestrip b{font-family:"Anton",sans-serif;font-size:${px(62)};color:var(--cream);
    letter-spacing:.01em;line-height:1}
  .datestrip span{font-weight:700;font-size:${px(24)};letter-spacing:.2em;
    color:var(--green-lit);text-transform:uppercase}
  .foot{display:flex;gap:${px(14)};font-size:${px(23)};margin-top:${px(26)}}
  .save{position:absolute;top:${px(66)};right:${px(72)};
    display:flex;flex-direction:column;align-items:center;justify-content:center;
    width:${px(184)};height:${px(184)};border-radius:50%;
    border:${px(3)} solid var(--green-lit);background:rgba(0,157,76,.15);
    transform:rotate(9deg)}
  .save s{font-size:${px(22)};letter-spacing:.14em;color:var(--green-lit);
    font-weight:700;text-decoration:none;text-transform:uppercase}
  .save strong{font-family:"Anton",sans-serif;font-size:${px(60)};color:var(--cream);line-height:1}
  .save span{font-size:${px(19)};letter-spacing:.1em;color:var(--cool);text-transform:uppercase}
  `;

  const body = square
    ? `
    <div class="wrap">
      <div class="brandrow">
        ${LOGO ? `<img src="${LOGO}" alt="">` : ""}
        <div class="brand">MOMENTUM ARENA</div>
      </div>
      <div class="save"><s>Save</s><strong>₹${DECEMBER_MIN_SAVING}</strong><span>a night</span></div>
      <div class="head">December<br><em>Night Slam</em></div>
      <!-- Anton's cap height leaves almost no gap below a line, so the
           price climbs into the headline's descender space without
           this. The banner does not need it: there the two sit in
           different columns. -->
      <div style="margin-top:${px(30)}">${priceBlock(196, 104, 34, 30)}</div>
      <div class="cond">Minimum ${DECEMBER_MIN_CONSECUTIVE} hours back-to-back</div>
      <div class="meta">
        <span>Cricket</span><span class="dot">•</span><span>Football</span>
        <span class="dot">•</span><span class="band">${NIGHT_BAND}</span>
      </div>
      <div class="datestrip"><b>1&ndash;31 DEC</b><span>every night</span></div>
      <div class="foot"><span>Book on the app</span><span>·</span>
        <b>momentumarena.com</b><span>·</span><span>Mathura</span></div>
    </div>`
    : `
    <div class="wrap">
      <div class="left">
        <div class="brandrow">
          ${LOGO ? `<img src="${LOGO}" alt="">` : ""}
          <div class="brand">MOMENTUM ARENA</div>
        </div>
        <div class="head">December<br><em>Night Slam</em></div>
        <div>
          <div class="meta">
            <span>Cricket</span><span class="dot">•</span><span>Football</span>
            <span class="dot">•</span><span class="band">${NIGHT_BAND}</span>
          </div>
          <div class="foot" style="margin-top:${px(10)}">
            <span>Book on the app</span><span>·</span>
            <b>momentumarena.com</b><span>·</span><span>Mathura</span>
          </div>
        </div>
      </div>
      <div class="right">
        <div class="dates">1&ndash;31 December</div>
        ${priceBlock(132, 70, 24, 21)}
        <div class="cond">Minimum ${DECEMBER_MIN_CONSECUTIVE} hours back-to-back</div>
        <div class="meta" style="font-size:${px(17)};gap:${px(10)};color:var(--cool)">
          <span>Save ₹${DECEMBER_MIN_SAVING} on a two-hour booking</span>
        </div>
      </div>
    </div>`;

  return `<!doctype html>
<html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@500;600;700&family=Michroma&display=swap" rel="stylesheet">
<style>${shared}${square ? sq : wide}</style></head>
<body>
  <div class="sky"></div>
  <div class="beam a"></div>
  <div class="beam b"></div>
  <div class="turf"></div>
  ${body}
</body></html>`;
}

function main() {
  mkdirSync(TMP, { recursive: true });
  mkdirSync(SERVED_DIR, { recursive: true });
  mkdirSync(DELIVERABLE_DIR, { recursive: true });

  console.log(`₹${DECEMBER_NIGHT_RATE}/hour · was ₹${DECEMBER_PEAK_RATE} · min ${DECEMBER_MIN_CONSECUTIVE} hrs · ${NIGHT_BAND}`);
  console.log(`code ${DECEMBER_CODE} (auto-applied)\n`);

  for (const v of VARIANTS) {
    const htmlPath = join(TMP, `${v.name}.html`);
    const pngPath = join(TMP, `${v.name}.png`);
    writeFileSync(htmlPath, html(v));

    execFileSync(
      CHROME,
      [
        "--headless",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        `--window-size=${v.width},${v.height}`,
        `--screenshot=${pngPath}`,
        "--virtual-time-budget=10000",
        `file://${htmlPath}`,
      ],
      { stdio: "ignore" },
    );

    const dir = v.dest === "served" ? SERVED_DIR : DELIVERABLE_DIR;
    if (v.webp) {
      const webpPath = join(dir, `${v.name}.webp`);
      execFileSync("cwebp", ["-q", "88", pngPath, "-o", webpPath], {
        stdio: "ignore",
      });
      console.log(`  ${webpPath}  (${v.width}×${v.height})`);
    } else {
      const finalPng = join(dir, `${v.name}.png`);
      writeFileSync(finalPng, readFileSync(pngPath));
      console.log(`  ${finalPng}  (${v.width}×${v.height})`);
    }
  }
}

main();
