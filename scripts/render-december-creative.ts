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
/**
  * The brand speed-ball. `icon.png` rather than `og-cover.jpg`
  * because it has a real alpha channel.
  *
  * The first attempt used the og-cover art and dropped its black with
  * a screen blend. JPEG black is not black — it is #0a0a0a with
  * compression noise — so the blend lifted the whole rectangle and
  * printed a visible lighter panel around the ball on the banner.
  * A cut-out PNG needs no blend and has no panel.
  */
const BALL = dataUri("public/icon.png", "image/png");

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
  // layout scaled: `k` only scales the banner between its two sizes,
  // which ARE the same composition.
  const k = v.width / 1500;
  const px = (n: number) => `${(square ? n : n * k).toFixed(2)}px`;

  // ── THE IDEA ────────────────────────────────────────────────────
  // A floodlit ground at night, with the arena's own speed-ball as
  // the hero. The first version was a dark rectangle with type on it
  // — competent and anonymous. What makes a sports poster is LIGHT:
  // a warm sodium glow against cold night, a turf plane in
  // perspective so the eye reads depth, and the mark the venue
  // already owns moving through it.
  //
  // Warm against cool is doing most of the work. Floodlights are
  // sodium-amber, the sky behind them is indigo, the turf is green
  // lit warm where the light pools and falling to black at the
  // edges. All three already exist in the brand: amber from the
  // ball, green from the app, black from the site.
  const shared = `
  *{margin:0;padding:0;box-sizing:border-box}
  :root{
    --ink:#04070C; --night:#0B1B2E; --deep:#061120;
    --green:#009D4C; --green-lit:#22C373; --turf:#0E5A33;
    --amber:#FFC93C; --amber-hot:#FFE7A3; --sodium:#FFB347;
    --cool:#93A8B6; --cream:#FFF6E8;
  }
  html,body{width:${v.width}px;height:${v.height}px;overflow:hidden}
  body{background:var(--ink);font-family:"Barlow Condensed",sans-serif;
       position:relative;-webkit-font-smoothing:antialiased}
  .stage{position:absolute;inset:0;overflow:hidden}

  /* 1. Night sky. Indigo at the horizon, near-black overhead — the
        way a lit ground actually looks from inside it. */
  .sky{position:absolute;inset:0;
    background:
      radial-gradient(90% 70% at 50% 100%, #14365A 0%, #0A1B2E 38%, #04070C 72%),
      linear-gradient(180deg, #02040A 0%, #061120 55%, #04070C 100%)}

  /* 2. The floodlight itself: a hot core, a sodium halo, and a
        starburst. Three layers because one radial gradient reads as
        a smudge, not a lamp. */
  .lamp{position:absolute;border-radius:50%;pointer-events:none}
  .lamp .core{position:absolute;inset:0;border-radius:50%;
    background:radial-gradient(circle, rgba(255,255,255,.95) 0%, rgba(255,231,163,.8) 18%,
      rgba(255,179,71,.35) 38%, rgba(255,179,71,0) 70%)}
  .lamp .burst{position:absolute;inset:-55%;
    background:
      linear-gradient(0deg,   rgba(0,0,0,0) 47.6%, rgba(255,222,150,.42) 50%, rgba(0,0,0,0) 52.4%),
      linear-gradient(90deg,  rgba(0,0,0,0) 48.4%, rgba(255,222,150,.30) 50%, rgba(0,0,0,0) 51.6%),
      linear-gradient(45deg,  rgba(0,0,0,0) 49.2%, rgba(255,222,150,.18) 50%, rgba(0,0,0,0) 50.8%),
      linear-gradient(135deg, rgba(0,0,0,0) 49.2%, rgba(255,222,150,.18) 50%, rgba(0,0,0,0) 50.8%);
    filter:blur(${px(1.2)})}

  /* 3. The throw. A cone, not a glow — it has a direction, and it is
        what makes the turf below it look lit rather than painted. */
  /* Dim and heavily blurred. At the first pass's opacity the two
     cones overlapped across the whole sky and turned the night
     brown — the one colour a floodlit ground never is. */
  .throw{position:absolute;pointer-events:none;
    background:linear-gradient(180deg, rgba(255,214,150,.15) 0%, rgba(255,179,71,.05) 40%, rgba(255,179,71,0) 76%);
    filter:blur(${px(34)});
    /* A blurred RECTANGLE still has corners, and at this contrast the
       bottom edge read as a hard wedge across the pitch. The mask
       fades the cone out on every side so it ends in air. */
    -webkit-mask-image:radial-gradient(58% 72% at 50% 6%, #000 0%, rgba(0,0,0,.55) 48%, rgba(0,0,0,0) 82%)}

  /* 4. Turf in PERSPECTIVE. rotateX on a tall plane makes the mown
        stripes converge, which is the whole difference between a
        green band at the bottom and a pitch going away from you. */
  /* A BASE, not a backdrop. The first pass gave the plane half the
     poster and the green swamped everything above it; the turf's job
     is to say "this is a pitch at night" and then get out of the way. */
  .ground{position:absolute;left:-30%;right:-30%;bottom:0;
    background:linear-gradient(180deg, rgba(2,11,8,0) 0%, #020B08 60%);overflow:hidden;
    height:${px(square ? 330 : 190)};
    perspective:${px(square ? 420 : 340)};perspective-origin:50% 0%;
    -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,0) 0%, #000 22%, #000 100%)}
  /* Taller than the box on purpose: rotateX foreshortens the plane,
     so a 100%-high one stops short of the bottom edge and the sky
     gradient shows through as a blue strip under the pitch. */
  .plane{position:absolute;left:0;right:0;top:0;height:300%;
    transform-origin:50% 0%;
    transform:rotateX(${square ? 70 : 74}deg);
    background:
      /* the light pool: brightest where the two throws overlap */
      radial-gradient(55% 44% at 50% 16%, rgba(90,230,160,.26) 0%, rgba(0,157,76,.09) 46%, rgba(0,0,0,0) 74%),
      repeating-linear-gradient(90deg,
        rgba(255,255,255,.045) 0 ${px(90)}, rgba(0,0,0,0) ${px(90)} ${px(180)}),
      linear-gradient(180deg, #0C5433 0%, #06301D 46%, #020B08 100%)}
  /* Horizon haze — stops the plane meeting the sky on a hard line. */
  .horizon{position:absolute;left:0;right:0;
    bottom:${px(square ? 318 : 182)};height:${px(square ? 130 : 80)};
    background:linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(34,195,115,.07) 55%, rgba(34,195,115,.14) 100%);
    filter:blur(${px(14)})}

  /* 5. Film grain. The one thing that stops a CSS gradient looking
        like a CSS gradient at poster size. */
  .grain{position:absolute;inset:0;opacity:.055;mix-blend-mode:overlay;
    background-image:url("data:image/svg+xml;utf8,\
<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>\
<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/></filter>\
<rect width='160' height='160' filter='url(%23n)'/></svg>")}
  .vignette{position:absolute;inset:0;
    background:radial-gradient(120% 95% at 50% 42%, rgba(0,0,0,0) 48%, rgba(0,0,0,.55) 100%)}

  /* 6. The ball. The venue's own mark, large and moving. The asset is
        drawn on black, so the screen blend drops its background
        against the night without needing a cut-out PNG. */
  .ball{position:absolute;pointer-events:none;
    filter:drop-shadow(0 ${px(10)} ${px(26)} rgba(0,0,0,.55))}
  .ball img{width:100%;height:100%;object-fit:contain;display:block}
  .ballglow{position:absolute;border-radius:50%;pointer-events:none;
    background:radial-gradient(circle, rgba(255,201,60,.34) 0%, rgba(255,179,71,.10) 45%, rgba(0,0,0,0) 72%);
    filter:blur(${px(14)})}

  /* ── type ─────────────────────────────────────────────── */
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column}
  .brandrow{display:flex;align-items:center;gap:${px(12)}}
  .brandrow img{height:${px(square ? 46 : 38)};width:auto;display:block}
  .brand{font-family:"Michroma",sans-serif;font-size:${px(square ? 18 : 15)};
    letter-spacing:.14em;color:var(--cream)}
  .eyebrow{font-weight:700;letter-spacing:.3em;text-transform:uppercase;
    color:var(--amber);font-size:${px(square ? 22 : 16)}}
  .head{font-family:"Anton",sans-serif;text-transform:uppercase;
    line-height:.83;color:var(--cream);letter-spacing:.004em;
    text-shadow:0 ${px(6)} ${px(30)} rgba(0,0,0,.65)}
  .head em{font-style:normal;color:transparent;
    -webkit-text-stroke:${px(square ? 2.6 : 2)} var(--green-lit)}

  /* The price as a struck slab rather than loose type — it is the
     one thing that has to survive being seen at thumbnail size. */
  .slab{display:inline-flex;align-items:flex-end;gap:${px(12)};
    background:linear-gradient(135deg, var(--amber) 0%, var(--sodium) 100%);
    color:#1A1203;transform:rotate(-2deg);
    box-shadow:0 ${px(12)} ${px(40)} rgba(255,179,71,.22);
    padding:${px(square ? 14 : 9)} ${px(square ? 28 : 18)} ${px(square ? 10 : 6)}}
  .slab .n{font-family:"Anton",sans-serif;line-height:.8;
    font-size:${px(square ? 150 : 96)};letter-spacing:-.02em}
  .slab .cur{font-family:"Anton",sans-serif;font-size:${px(square ? 76 : 50)};
    line-height:.8;padding-bottom:${px(square ? 10 : 6)}}
  .slab .per{font-weight:700;text-transform:uppercase;letter-spacing:.1em;
    font-size:${px(square ? 26 : 17)};padding-bottom:${px(square ? 18 : 11)}}
  .wasrow{display:flex;align-items:center;gap:${px(10)};
    font-weight:700;color:var(--cream);font-size:${px(square ? 24 : 17)};
    text-transform:uppercase;letter-spacing:.1em;
    text-shadow:0 ${px(2)} ${px(12)} rgba(0,0,0,.75)}
  .wasrow s{color:var(--cool);font-weight:600}
  .wasrow b{color:var(--amber);font-weight:700}

  .cond{display:inline-flex;align-items:center;gap:${px(10)};
    border:${px(2)} solid var(--green-lit);color:var(--green-lit);
    background:rgba(0,157,76,.12);
    font-weight:700;text-transform:uppercase;letter-spacing:.09em;
    border-radius:${px(999)};
    padding:${px(square ? 12 : 8)} ${px(square ? 24 : 16)};
    font-size:${px(square ? 27 : 18)}}
  .meta{display:flex;align-items:center;font-weight:600;text-transform:uppercase;
    letter-spacing:.14em;color:var(--cream)}
  .meta .dot{color:var(--amber)}
  .foot{font-weight:600;text-transform:uppercase;letter-spacing:.17em;
    color:var(--cool)}
  .foot b{color:var(--cream);font-weight:700}
  `;

  const sq = `
  .lamp.l{width:${px(150)};height:${px(150)};top:${px(-26)};left:${px(96)}}
  .lamp.r{width:${px(190)};height:${px(190)};top:${px(-52)};right:${px(70)}}
  .throw.l{top:${px(20)};left:${px(-70)};width:${px(520)};height:${px(760)};
    transform:rotate(9deg)}
  .throw.r{top:${px(-10)};right:${px(-110)};width:${px(620)};height:${px(880)};
    transform:rotate(-11deg)}
  /* The ball crosses the horizon rather than floating in one half —
     it is the only object in the scene, so it has to belong to both
     the sky it came from and the pitch it is heading for. */
  .ball{width:${px(620)};height:${px(620)};top:${px(430)};right:${px(-40)};
    transform:rotate(-10deg)}
  .ballglow{width:${px(430)};height:${px(430)};top:${px(510)};right:${px(20)}}
  .wrap{padding:${px(68)} ${px(74)} ${px(62)}}
  .brandrow{margin-bottom:${px(40)}}
  .eyebrow{margin-bottom:${px(10)}}
  .head{font-size:${px(112)}}
  .slab{margin-top:${px(30)};align-self:flex-start}
  .wasrow{margin-top:${px(16)}}
  .cond{margin-top:${px(20)};align-self:flex-start}
  /* Pushed to the floor so the composition reaches the bottom edge.
     The first pass left a third of the poster empty green. */
  .meta{margin-top:auto;gap:${px(14)};font-size:${px(26)};
    text-shadow:0 ${px(2)} ${px(14)} rgba(0,0,0,.8)}
  .foot{margin-top:${px(12)};font-size:${px(21)};display:flex;gap:${px(12)};
    text-shadow:0 ${px(2)} ${px(14)} rgba(0,0,0,.8)}
  `;

  const wide = `
  .lamp.l{width:${px(120)};height:${px(120)};top:${px(-34)};left:${px(120)}}
  .lamp.r{width:${px(150)};height:${px(150)};top:${px(-48)};right:${px(300)}}
  .throw.l{top:${px(10)};left:${px(-40)};width:${px(460)};height:${px(560)};
    transform:rotate(8deg)}
  .throw.r{top:${px(-10)};right:${px(140)};width:${px(520)};height:${px(620)};
    transform:rotate(-9deg)}
  /* Fully on canvas: this is the brand mark, so it does not get
     cropped by the edge for the sake of a dynamic angle. */
  .ball{width:${px(400)};height:${px(400)};top:${px(52)};right:${px(26)};
    transform:rotate(-8deg)}
  .ballglow{width:${px(300)};height:${px(300)};top:${px(100)};right:${px(60)}}
  .wrap{padding:${px(44)} ${px(60)};display:grid;
    grid-template-columns:auto auto 1fr;align-items:center;column-gap:${px(46)}}
  .col-id{display:flex;flex-direction:column;justify-content:center;gap:${px(14)}}
  .col-price{display:flex;flex-direction:column;align-items:flex-start;gap:${px(12)}}
  .head{font-size:${px(66)}}
  .meta{gap:${px(11)};font-size:${px(17)}}
  .foot{font-size:${px(15)};display:flex;gap:${px(9)};margin-top:${px(4)}}
  `;

  const scenery = `
    <div class="stage">
      <div class="sky"></div>
      <div class="lamp l"><div class="burst"></div><div class="core"></div></div>
      <div class="lamp r"><div class="burst"></div><div class="core"></div></div>
      <div class="throw l"></div>
      <div class="throw r"></div>
      <div class="horizon"></div>
      <div class="ground"><div class="plane"></div></div>
      <div class="ballglow"></div>
      ${BALL ? `<div class="ball"><img src="${BALL}" alt=""></div>` : ""}
      <div class="vignette"></div>
      <div class="grain"></div>
    </div>`;

  const body = square
    ? `
    <div class="wrap">
      <div class="brandrow">
        ${LOGO ? `<img src="${LOGO}" alt="">` : ""}
        <div class="brand">MOMENTUM ARENA</div>
      </div>
      <div class="eyebrow">1&ndash;31 December &middot; Mathura</div>
      <div class="head">Night<br><em>Slam</em></div>
      <div class="slab">
        <span class="cur">₹</span><span class="n">${DECEMBER_NIGHT_RATE}</span>
        <span class="per">per hour</span>
      </div>
      <div class="wasrow"><s>₹${DECEMBER_PEAK_RATE}</s><span>&middot;</span>
        <b>save ₹${DECEMBER_MIN_SAVING} a night</b></div>
      <div class="cond">Minimum ${DECEMBER_MIN_CONSECUTIVE} hours back-to-back</div>
      <div class="meta"><span>Cricket</span><span class="dot">•</span><span>Football</span>
        <span class="dot">•</span><span>${NIGHT_BAND}</span></div>
      <div class="foot"><span>Book on the app</span><span>·</span>
        <b>momentumarena.com</b></div>
    </div>`
    : `
    <div class="wrap">
      <div class="col-id">
        <div class="brandrow">
          ${LOGO ? `<img src="${LOGO}" alt="">` : ""}
          <div class="brand">MOMENTUM ARENA</div>
        </div>
        <div class="head">Night<br><em>Slam</em></div>
        <div class="meta"><span>Cricket</span><span class="dot">•</span><span>Football</span>
          <span class="dot">•</span><span>${NIGHT_BAND}</span></div>
      </div>
      <div class="col-price">
        <div class="eyebrow">1&ndash;31 December</div>
        <div class="slab">
          <span class="cur">₹</span><span class="n">${DECEMBER_NIGHT_RATE}</span>
          <span class="per">per hour</span>
        </div>
        <div class="wasrow"><s>₹${DECEMBER_PEAK_RATE}</s><span>&middot;</span>
          <b>save ₹${DECEMBER_MIN_SAVING}</b></div>
        <div class="cond">Minimum ${DECEMBER_MIN_CONSECUTIVE} hours back-to-back</div>
        <div class="foot"><span>Book on the app</span><span>·</span>
          <b>momentumarena.com</b></div>
      </div>
      <div></div>
    </div>`;

  return `<!doctype html>
<html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@500;600;700&family=Michroma&display=swap" rel="stylesheet">
<style>${shared}${square ? sq : wide}</style></head>
<body>${scenery}${body}</body></html>`;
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
