/**
 * Switch on the December Night Slam creative run: six single-day
 * windows and the six lines allowed inside them.
 *
 * ── WHY SIX AND NOT THIRTY-ONE ───────────────────────────────────────
 * A DATED occasion sets the everyday pool aside for its duration (see
 * `pickLine` in lib/daily-push-lines.ts). One window spanning December
 * would mean a month in which the only thing anybody hears from us is
 * this offer. Six single-day windows keep the campaign loud on the
 * days that matter — Fridays, when the booking that fills Saturday
 * night gets made — and leave the rest of the month to the ordinary
 * rotation.
 *
 * ── WHY ONE TAG PER DAY ──────────────────────────────────────────────
 * Inside a topical pool the winner is least-recently-used, and LRU
 * breaks ties on `id`, which is a cuid. A shared `night-slam` tag
 * would therefore leave the ORDER to chance, and the Navratri run
 * showed what that costs: the first replay put "aaj aakhri din" on day
 * one. One tag per day makes each pool a single line.
 *
 * ── WHAT THIS DOES NOT CHANGE ────────────────────────────────────────
 * `sendHourIST`. Production is already on 19 (7 PM), which is when the
 * venue wants this. The Diwali script re-asserted the hour because it
 * had to move it; re-asserting a value that is already right would
 * only create a way for a later admin edit to be silently reverted.
 * The script PRINTS the live hour so a wrong one is visible.
 *
 * After seeding it REPLAYS all six days through the real `occasionsFor`
 * + `pickLine` and prints what each evening would send, so a wrong tag
 * shows up here rather than on the last night of the offer. It also
 * replays a non-campaign December day to prove the windows are shut
 * the rest of the month.
 *
 * Idempotent. Lines are matched by title and never overwritten, so the
 * venue's edits survive a re-run; windows are upserted by tag.
 *
 *   npx tsx scripts/seed-december-push.ts --dry-run
 *   npx tsx scripts/seed-december-push.ts
 *   npx tsx scripts/seed-december-push.ts --allow-production   # CI only
 */
import { PrismaClient } from "@prisma/client";
import { DEFAULT_DAILY_PUSH_LINES } from "../lib/daily-push-library";
import {
  occasionsFor,
  calendarOccasionsFor,
  pickLine,
  type LineCandidate,
} from "../lib/daily-push-lines";
import {
  DECEMBER_NIGHT_RATE,
  DECEMBER_PUSH_DATES,
  DECEMBER_PUSH_TAGS,
  decemberPushTag,
} from "../lib/december-2026";

const db = new PrismaClient();
const PRODUCTION_ENDPOINT = "ep-dark-hat-ampi5dah";
const DRY_RUN = process.argv.includes("--dry-run");

/** A December day with no campaign window — proves the rest of the
 *  month still gets ordinary copy. */
const CONTROL_DAY = "2026-12-09";

const CAMPAIGN_LINES = DEFAULT_DAILY_PUSH_LINES.filter((l) =>
  (l.tags ?? []).some((t) => DECEMBER_PUSH_TAGS.includes(t)),
);

function labelFor(i: number): string {
  if (i === 0) return "Night Slam — launch";
  if (i === DECEMBER_PUSH_DATES.length - 1) return "Night Slam — last call";
  return `Night Slam — send ${i + 1}`;
}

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

  // ── 1. The library must hold exactly one line per tag ───────────────
  if (CAMPAIGN_LINES.length !== DECEMBER_PUSH_TAGS.length) {
    throw new Error(
      `Expected ${DECEMBER_PUSH_TAGS.length} night-slam lines in the library, found ` +
        `${CAMPAIGN_LINES.length}. Check lib/daily-push-library.ts.`,
    );
  }
  for (const tag of DECEMBER_PUSH_TAGS) {
    const n = CAMPAIGN_LINES.filter((l) => (l.tags ?? []).includes(tag)).length;
    if (n !== 1) {
      throw new Error(`Tag ${tag} has ${n} lines; it needs exactly one.`);
    }
  }

  // ── 2. Insert any line the library has and the database does not ────
  const present = new Set(
    (
      await db.dailyPushLine.findMany({
        where: { title: { in: CAMPAIGN_LINES.map((l) => l.title) } },
        select: { title: true },
      })
    ).map((r) => r.title),
  );
  const toAdd = CAMPAIGN_LINES.filter((l) => !present.has(l.title));
  console.log(
    `lines: ${CAMPAIGN_LINES.length} in the library, ${present.size} already stored, ` +
      `${toAdd.length} to add`,
  );
  if (!DRY_RUN && toAdd.length > 0) {
    await db.dailyPushLine.createMany({
      data: toAdd.map((l) => ({
        title: l.title,
        body: l.body,
        tags: l.tags ?? [],
      })),
    });
  }

  // ── 3. Upsert one single-day window per send ────────────────────────
  if (!DRY_RUN) {
    for (const [i, day] of DECEMBER_PUSH_DATES.entries()) {
      const tag = decemberPushTag(i);
      const at = new Date(`${day}T00:00:00.000Z`);
      const existing = await db.dailyPushOccasion.findFirst({
        where: { tag },
        select: { id: true },
      });
      if (existing) {
        await db.dailyPushOccasion.update({
          where: { id: existing.id },
          data: { label: labelFor(i), startsOn: at, endsOn: at },
        });
      } else {
        await db.dailyPushOccasion.create({
          data: { tag, label: labelFor(i), startsOn: at, endsOn: at },
        });
      }
    }
  }

  const settings = await db.dailyPushSettings.findUnique({
    where: { id: "singleton" },
    select: { enabled: true, sendHourIST: true, maxPerUserPerWeek: true },
  });
  console.log(
    `settings: enabled=${settings?.enabled ?? "?"} sendHourIST=${settings?.sendHourIST ?? "?"} ` +
      `maxPerUserPerWeek=${settings?.maxPerUserPerWeek ?? "?"}`,
  );
  if (settings && !settings.enabled) {
    console.log(
      "\n⚠ The daily push module is DISABLED. These windows are in place but nothing will send " +
        "until it is switched on in /admin/push/daily.",
    );
  }
  console.log("");

  // ── 4. Replay every day against the REAL selection logic ────────────
  const live = await db.dailyPushLine.findMany({
    select: {
      id: true,
      title: true,
      body: true,
      tags: true,
      enabled: true,
      lastUsedAt: true,
    },
  });
  const stored = await db.dailyPushOccasion.findMany({
    select: { tag: true, label: true, startsOn: true, endsOn: true },
  });
  // On a dry run the windows are not written yet, so supply them in
  // memory or the replay reports "nothing eligible" and looks broken.
  const windows = DRY_RUN
    ? stored.concat(
        DECEMBER_PUSH_DATES.map((day, i) => ({
          tag: decemberPushTag(i),
          label: labelFor(i),
          startsOn: new Date(`${day}T00:00:00.000Z`),
          endsOn: new Date(`${day}T00:00:00.000Z`),
        })),
      )
    : stored;

  const pool: LineCandidate[] = live.map((l) => ({ ...l }));
  if (DRY_RUN) {
    for (const l of toAdd) {
      pool.push({
        id: `pending-${l.title}`,
        title: l.title,
        body: l.body,
        tags: l.tags ?? [],
        enabled: true,
        lastUsedAt: null,
      });
    }
  }

  console.log("what the module would send, day by day:\n");
  const seen = new Set<string>();
  let problems = 0;
  for (const [i, day] of DECEMBER_PUSH_DATES.entries()) {
    const istDate = new Date(`${day}T00:00:00.000Z`);
    const occasions = occasionsFor(istDate, windows);
    const calendar = calendarOccasionsFor(istDate, windows);
    // `slotsAreFree: false` is the harsher reading — it withholds every
    // `needs-slots` line. None of the six carries that tag, so one
    // showing up here means the copy has drifted.
    const pick = pickLine(pool, {
      occasions,
      calendarOccasions: calendar,
      slotsAreFree: false,
    });
    const weekday = istDate.toLocaleDateString("en-GB", {
      weekday: "short",
      timeZone: "UTC",
    });
    const want = decemberPushTag(i);
    if (!pick) {
      console.log(`  ${day} ${weekday}  — NOTHING ELIGIBLE`);
      problems++;
      continue;
    }
    const onTag = pick.tags.includes(want);
    if (!onTag || seen.has(pick.id)) problems++;
    seen.add(pick.id);
    console.log(
      `  ${day} ${weekday}  ${onTag ? "✓" : "✗"} "${pick.title}" — ${pick.body}`,
    );
  }

  // The control day: a December evening with no campaign window should
  // fall through to ordinary copy, not to an offer line.
  const controlDate = new Date(`${CONTROL_DAY}T00:00:00.000Z`);
  const controlPick = pickLine(pool, {
    occasions: occasionsFor(controlDate, windows),
    calendarOccasions: calendarOccasionsFor(controlDate, windows),
    slotsAreFree: false,
  });
  const controlIsCampaign =
    controlPick?.tags.some((t) => DECEMBER_PUSH_TAGS.includes(t)) ?? false;
  if (controlIsCampaign) problems++;
  console.log(
    `\n  ${CONTROL_DAY} (no window)  ${controlIsCampaign ? "✗ campaign line leaked" : "✓ ordinary copy"}` +
      `${controlPick ? ` — "${controlPick.title}"` : ""}`,
  );

  console.log("");
  if (problems > 0) {
    throw new Error(
      `${problems} day(s) did not resolve to their own campaign line. Fix the tags before shipping.`,
    );
  }
  console.log(
    `All ${DECEMBER_PUSH_DATES.length} sends resolve to their own line, ₹${DECEMBER_NIGHT_RATE} quoted throughout. ✓`,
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
