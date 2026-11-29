/**
 * One-shot: create (or refresh) the NIGHT1800 December coupon.
 *
 * NIGHT SLAM: ₹1800 per hour for CRICKET and FOOTBALL on night slots,
 * when the customer books at least two hours back-to-back, on every
 * date PLAYED 1–31 Dec 2026 (IST, inclusive). Auto-applied.
 *
 * ── WHY TARGET_PRICE, AND WHY NO HOUR CONDITION ──────────────────────
 * "₹1800 an hour" is a price, not a discount, and the two price bands
 * need different amounts off (₹200 off peak, nothing off daytime). No
 * percentage or flat amount expresses that; TARGET_PRICE prices per
 * slot and floors the saving at zero.
 *
 * That floor is also what makes the offer night-only without an hour
 * rule: daytime is ₹1600, already below ₹1800, so it is untouched.
 * The seeder PRINTS what the target does to every live court and band
 * and refuses to write if nothing comes down — the number is checked
 * against the real PricingRule table rather than assumed.
 *
 * An explicit TIME_WINDOW condition would have been wrong, not merely
 * redundant: it checks the hour the customer is REDEEMING at, not the
 * hours being booked. See lib/december-2026.ts.
 *
 * ── THE PART THAT IS NEW ─────────────────────────────────────────────
 * MIN_CONSECUTIVE_SLOTS. The offer is sold as a block: two hours with
 * a gap leaves the pitch empty in between. The condition asks for a
 * RUN of hours, evaluated server-side against the hold, and refuses
 * when it cannot see one. A three-hour block gets ₹1800 on all three.
 *
 * ── TWO DATE WINDOWS, TWO JOBS ───────────────────────────────────────
 *   validFrom / validUntil   WHEN the coupon may be redeemed.
 *   BOOKING_DATE condition   WHICH DAY is being played.
 * Redemption opens immediately so bookings made in November for
 * December nights carry the rate. Setting validFrom to 1 Dec would
 * read correctly and quietly refuse every advance booking (gotcha 20).
 *
 * The bowling machine is excluded explicitly: it is a CRICKET court,
 * so sportFilter alone would sweep it in. At ₹250 a half hour the
 * floor would ignore it anyway, but the exclusion keeps the coupon
 * reading like FLAT100 and DIWALI1500 and stops it discounting the
 * machine if that rate ever rises above ₹1800.
 *
 * Idempotent. Re-running updates in place and re-syncs both conditions.
 *
 *   DATABASE_URL=... npx tsx scripts/seed-december-coupon.ts --dry-run
 *   DATABASE_URL=... npx tsx scripts/seed-december-coupon.ts
 *   npx tsx scripts/seed-december-coupon.ts --allow-production   # CI only
 */
import { PrismaClient } from "@prisma/client";
import {
  DECEMBER_CODE,
  DECEMBER_FROM,
  DECEMBER_MIN_CONSECUTIVE,
  DECEMBER_NIGHT_RATE,
  DECEMBER_TO,
} from "../lib/december-2026";

const db = new PrismaClient();

const PRODUCTION_ENDPOINT = "ep-dark-hat-ampi5dah";
const UNLIMITED_PER_USER = 1_000_000;

/** Last moment the coupon can be redeemed: end of the final play date, IST. */
const VALID_UNTIL = new Date(`${DECEMBER_TO}T23:59:59+05:30`);

const DESCRIPTION =
  `December Night Slam — cricket & football at ₹${DECEMBER_NIGHT_RATE}/hour on night slots, ` +
  `minimum ${DECEMBER_MIN_CONSECUTIVE} hours back-to-back, played 1–31 Dec 2026`;

const DRY_RUN = process.argv.includes("--dry-run");
const SPORTS = ["CRICKET", "FOOTBALL"] as const;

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
  console.log("");

  // What the target actually does to the live price table. Printed
  // before anything is written: a rate above every court's price would
  // seed a coupon that does nothing while the campaign advertises it.
  const configs = await db.courtConfig.findMany({
    where: { sport: { in: [...SPORTS] }, isActive: true },
    select: {
      sport: true,
      label: true,
      category: true,
      prices: { select: { timeType: true, pricePerSlot: true } },
    },
    orderBy: [{ sport: "asc" }, { label: "asc" }],
  });

  console.log(`what ₹${DECEMBER_NIGHT_RATE}/slot does to each court:\n`);
  let discounted = 0;
  let daytimeTouched = 0;
  for (const c of configs) {
    const excluded = c.category === "BOWLING_MACHINE";
    const bands = [
      ...new Set(c.prices.map((p) => `${p.timeType}:${p.pricePerSlot}`)),
    ]
      .map((k) => {
        const [timeType, raw] = k.split(":");
        const price = Number(raw);
        const pays = excluded ? price : Math.min(price, DECEMBER_NIGHT_RATE);
        const saving = price - pays;
        if (saving > 0) {
          discounted++;
          if (timeType !== "PEAK") daytimeTouched++;
        }
        return `${timeType === "PEAK" ? "night" : "day  "} ₹${price} → ₹${pays}${
          saving > 0 ? `  (−₹${saving})` : excluded ? "  excluded" : "  unchanged"
        }`;
      })
      .sort();
    console.log(`  ${c.sport} · ${c.label}`);
    for (const b of bands) console.log(`      ${b}`);
  }
  console.log("");
  if (discounted === 0) {
    throw new Error(
      `₹${DECEMBER_NIGHT_RATE} is at or above every cricket/football price, so this coupon ` +
        `would discount nothing while the campaign advertises it.`,
    );
  }
  // The offer is sold as night-only, and nothing in the coupon enforces
  // that — the per-slot floor does, because daytime is cheaper than the
  // target. If that stops being true the advertising becomes wrong.
  if (daytimeTouched > 0) {
    throw new Error(
      `₹${DECEMBER_NIGHT_RATE} would discount a DAYTIME band too, but the campaign says ` +
        `night only. Either the off-peak price rose above the target, or the target is too ` +
        `high — add an explicit hour condition before shipping this.`,
    );
  }
  console.log(`${discounted} night band(s) come down, 0 daytime bands touched. ✓\n`);

  const superadmin = await db.adminUser.findUnique({
    where: { username: "gamelord" },
    select: { id: true },
  });
  if (!superadmin) {
    throw new Error(
      "Expected superadmin `gamelord` to exist (provisioned by prisma/seed.ts).",
    );
  }

  const shared = {
    description: DESCRIPTION,
    scope: "SPORTS" as const,
    type: "TARGET_PRICE" as const,
    value: DECEMBER_NIGHT_RATE, // the price PAID per slot, not an amount off
    maxDiscount: null,
    maxUses: null,
    maxUsesPerUser: UNLIMITED_PER_USER,
    minAmount: null,
    sportFilter: [...SPORTS],
    categoryFilter: [],
    categoryExclude: ["BOWLING_MACHINE"] as ["BOWLING_MACHINE"],
    userGroupFilter: [],
    validPlatforms: [], // web and app alike
    isStackable: false,
    stackGroup: null,
    isPublic: true,
    isSystemCode: false,
    autoApply: true,
    // Off, like every TARGET_PRICE before it: the slot tiles are drawn
    // without a play date OR a selection, so a strikethrough would
    // promise ₹1800 on dates outside December and on single hours that
    // do not meet the two-hour minimum. See the guard in
    // actions/sport-promo.ts.
    showStrikethrough: false,
    validUntil: VALID_UNTIL,
    isActive: true,
  };

  const existing = await db.coupon.findUnique({
    where: { code: DECEMBER_CODE },
    select: { id: true },
  });

  if (DRY_RUN) {
    console.log(`WOULD ${existing ? "UPDATE" : "CREATE"} ${DECEMBER_CODE}`);
    console.log(`  ₹${DECEMBER_NIGHT_RATE}/slot on ${shared.sportFilter.join(" + ")}`);
    console.log(`  minimum    : ${DECEMBER_MIN_CONSECUTIVE} consecutive hours`);
    console.log(`  excluding  : ${shared.categoryExclude.join(", ")}`);
    console.log(`  play dates : ${DECEMBER_FROM} → ${DECEMBER_TO} (IST, inclusive)`);
    console.log(`  redeemable : now → ${VALID_UNTIL.toISOString()}`);
    console.log(`  autoApply  : ${shared.autoApply}`);
    await db.$disconnect();
    return;
  }

  const id = existing
    ? (
        await db.coupon.update({
          where: { code: DECEMBER_CODE },
          // validFrom deliberately absent: re-running must not push the
          // redemption window forward and strand advance bookings.
          data: shared,
          select: { id: true },
        })
      ).id
    : (
        await db.coupon.create({
          data: {
            ...shared,
            code: DECEMBER_CODE,
            validFrom: new Date(),
            createdBy: superadmin.id,
          },
          select: { id: true },
        })
      ).id;

  // Replace rather than append: two rows of the same type would BOTH
  // have to pass, so a stale one from an earlier run silently narrows
  // the promo to nothing.
  await db.couponCondition.deleteMany({
    where: {
      couponId: id,
      conditionType: { in: ["BOOKING_DATE", "MIN_CONSECUTIVE_SLOTS"] },
    },
  });
  await db.couponCondition.createMany({
    data: [
      {
        couponId: id,
        conditionType: "BOOKING_DATE",
        conditionValue: JSON.stringify({ from: DECEMBER_FROM, to: DECEMBER_TO }),
      },
      {
        couponId: id,
        conditionType: "MIN_CONSECUTIVE_SLOTS",
        conditionValue: JSON.stringify({
          minConsecutive: DECEMBER_MIN_CONSECUTIVE,
        }),
      },
    ],
  });

  const check = await db.coupon.findUnique({
    where: { id },
    select: {
      code: true,
      type: true,
      value: true,
      sportFilter: true,
      autoApply: true,
      isActive: true,
      categoryExclude: true,
      validFrom: true,
      validUntil: true,
      conditions: { select: { conditionType: true, conditionValue: true } },
    },
  });
  console.log(`${existing ? "Updated" : "Created"} ${DECEMBER_CODE} (id=${id})`);
  console.log(`  ${check!.type} ₹${check!.value}/slot on ${check!.sportFilter.join(" + ")}`);
  console.log(`  excluding  : ${check!.categoryExclude.join(", ") || "nothing"}`);
  console.log(`  autoApply=${check!.autoApply} active=${check!.isActive}`);
  console.log(`  redeemable : ${check!.validFrom.toISOString()} → ${check!.validUntil.toISOString()}`);
  for (const c of check!.conditions) {
    console.log(`  condition  : ${c.conditionType} ${c.conditionValue}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
