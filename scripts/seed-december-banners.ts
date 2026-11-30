/**
 * Put the December Night Slam banners on the website and in the app.
 *
 * Three placements, one row each so they can be retired or reordered
 * independently:
 *   HOME_TOP        the full-width strip above the fold
 *   BOOK_SPORT      the choose-your-sport page, where intent is highest
 *   SLOT_SELECTION  the slot grid, restricted to CRICKET and FOOTBALL
 *                   via `slotSports` — a pickleball player seeing a
 *                   cricket-and-football offer is noise, and worse, it
 *                   reads as a price they could get.
 *
 * ── THE BANNER RETIRES ITSELF ────────────────────────────────────────
 * Each row is linked to the NIGHT1800 coupon by `couponId`.
 * `getLivePromoBanners` treats a coupon-linked banner as live only
 * while that coupon is active AND inside its own validity window, so
 * on 1 January these disappear on their own. That is the whole reason
 * to link them rather than lean on `endsAt`: one date to maintain, and
 * it is the one the offer already has. `endsAt` is set anyway as a
 * belt-and-braces stop in case the coupon is ever unlinked.
 *
 * The artwork is produced by scripts/render-december-creative.ts,
 * which reads the same constants, so the price on the image and the
 * price in the coupon cannot disagree.
 *
 * Idempotent: rows are matched on title and updated in place.
 *
 *   npx tsx scripts/seed-december-banners.ts --dry-run
 *   npx tsx scripts/seed-december-banners.ts
 *   npx tsx scripts/seed-december-banners.ts --allow-production   # CI only
 */
import { PrismaClient, type BannerPlacement, type Sport } from "@prisma/client";
import { DECEMBER_CODE, DECEMBER_NIGHT_RATE, DECEMBER_TO } from "../lib/december-2026";

const db = new PrismaClient();
const PRODUCTION_ENDPOINT = "ep-dark-hat-ampi5dah";
const DRY_RUN = process.argv.includes("--dry-run");

const WEB_IMAGE = "/promo/december-night-slam-web.webp";
const APP_IMAGE = "/promo/december-night-slam-app.webp";
/** Both renders are 3:1 on purpose — one row carries one ratio, and
 *  the app reserves layout with it before the image loads. */
const ASPECT = 3;

const ENDS_AT = new Date(`${DECEMBER_TO}T23:59:59+05:30`);

type Row = {
  title: string;
  placement: BannerPlacement[];
  slotSports: Sport[];
  sortOrder: number;
};

const ROWS: Row[] = [
  { title: "December Night Slam — home", placement: ["HOME_TOP"], slotSports: [], sortOrder: 0 },
  { title: "December Night Slam — book", placement: ["BOOK_SPORT"], slotSports: [], sortOrder: 0 },
  {
    title: "December Night Slam — slots",
    placement: ["SLOT_SELECTION"],
    // Cricket and football only: the offer does not touch the other
    // sports, and a banner on a pickleball slot page would advertise
    // a rate that court never gets.
    slotSports: ["CRICKET", "FOOTBALL"],
    sortOrder: 0,
  },
];

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url) throw new Error("DATABASE_URL is not set.");
  const isProduction = url.includes(PRODUCTION_ENDPOINT);
  if (isProduction && !DRY_RUN && !process.argv.includes("--allow-production")) {
    throw new Error(
      "REFUSING TO RUN: that is the PRODUCTION branch. Pass --allow-production if you mean it.",
    );
  }
  console.log(`database: ${url.match(/@([^/?]+)/)?.[1] ?? "unknown"}`);
  if (DRY_RUN) console.log("DRY RUN — nothing will be written");

  const coupon = await db.coupon.findUnique({
    where: { code: DECEMBER_CODE },
    select: { id: true, isActive: true, validUntil: true },
  });
  // A DRY RUN of the whole campaign hits this before the coupon step
  // has created anything, so a missing coupon there is expected and
  // must not fail the rehearsal — that is the run you do precisely to
  // find out whether the real one will work. On a real run it stays a
  // hard stop: a banner with no couponId does not retire with the
  // offer, and January opens with December's price on the homepage.
  if (!coupon && !DRY_RUN) {
    throw new Error(
      `Coupon ${DECEMBER_CODE} does not exist yet. Run scripts/seed-december-coupon.ts first — ` +
        `the banners link to it so they retire with the offer.`,
    );
  }
  console.log(
    coupon
      ? `coupon ${DECEMBER_CODE}: active=${coupon.isActive} until=${coupon.validUntil.toISOString()}`
      : `coupon ${DECEMBER_CODE}: not created yet — the real run seeds it first and links these rows to it`,
  );
  console.log(`artwork: ${WEB_IMAGE} (web) · ${APP_IMAGE} (app) · ₹${DECEMBER_NIGHT_RATE}\n`);

  for (const row of ROWS) {
    const existing = await db.promoBanner.findFirst({
      where: { title: row.title },
      select: { id: true },
    });
    const data = {
      imageUrl: WEB_IMAGE,
      appImageUrl: APP_IMAGE,
      aspectRatio: ASPECT,
      linkUrl: "/book",
      placement: row.placement,
      slotSports: row.slotSports,
      couponId: coupon?.id ?? null,
      startsAt: null,
      endsAt: ENDS_AT,
      isActive: true,
      sortOrder: row.sortOrder,
    };

    if (DRY_RUN) {
      console.log(
        `  WOULD ${existing ? "UPDATE" : "CREATE"}  ${row.title}  [${row.placement.join(", ")}]` +
          `${row.slotSports.length ? ` sports=${row.slotSports.join("+")}` : ""}`,
      );
      continue;
    }

    if (existing) {
      await db.promoBanner.update({ where: { id: existing.id }, data });
    } else {
      await db.promoBanner.create({ data: { ...data, title: row.title } });
    }
    console.log(
      `  ${existing ? "updated" : "created"}  ${row.title}  [${row.placement.join(", ")}]` +
        `${row.slotSports.length ? ` sports=${row.slotSports.join("+")}` : ""}`,
    );
  }

  console.log(
    `\nLive until ${ENDS_AT.toISOString()}, and automatically off when ${DECEMBER_CODE} expires.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
