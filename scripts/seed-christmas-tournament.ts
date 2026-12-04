/**
 * Momentum Christmas Cup 2026 — create the tournament, as a DRAFT.
 *
 * 12 teams, 4 pools of 3, one qualifier each, 15 matches across five
 * evenings of 7–10pm, 21–25 December. Entry ₹5,100. ₹21,000 to the
 * winner, ₹11,000 to the runner-up, trophies for both plus most runs
 * and most wickets. Every number comes from lib/christmas-cup-2026.ts.
 *
 * ── IT STAYS A DRAFT, AND THAT HAS A CONSEQUENCE ─────────────────────
 * The venue asked for a draft, so `status` is DRAFT and this script
 * never advances it. Two things follow, and both are deliberate:
 *
 *   NOTHING IS PUBLIC. A draft is absent from the tournaments list on
 *   the website and in the app, and its slug 404s.
 *
 *   NOTHING SENDS. `driveRefusal` in lib/tournament-reg-drive.ts
 *   refuses any status other than REG_OPEN — "driving people to a page
 *   that cannot take their money is worse than silence". So the daily
 *   registration drive configured here is ARMED, NOT RUNNING. It
 *   starts on its own the first 16:00 IST after an admin walks the
 *   tournament DRAFT → PUBLISHED → REG_OPEN, and stops on its own when
 *   the draw fills or registration closes.
 *
 * ── THE PUSH COSTS NO DATABASE TIME ──────────────────────────────────
 * No cron is added. `/api/cron/tournament-reg-drive` already runs at
 * `30 * * * *` — hourly, on the same wake every other cron shares —
 * and does nothing 23 hours out of 24 per tournament. Putting the
 * drive at 16:00 IST rides a wake that already exists, so
 * `awakeMinutesPerDay` in .github/db-cost-baseline.json is unchanged
 * at 120 and scripts/check-db-cost.ts stays green. See
 * docs/NEON-COMPUTE-COST.md for why that is the only thing that
 * matters here: a cron's cadence, not its workload, is the bill.
 *
 * ── SLOTS ARE OPT-IN ─────────────────────────────────────────────────
 * `--with-slots` blocks 7–10pm on the cricket full field for all five
 * dates. That is 15 SlotBlock rows and it takes 15 PEAK hours off
 * public sale immediately, in the same month the December Night Slam
 * offer is advertising night cricket. Real money, so it is a separate
 * decision from creating the tournament and not the default. Existing
 * bookings are never cancelled — blocking only stops new ones — and
 * any that already sit in the window are reported so they can be moved
 * by hand.
 *
 * Idempotent. The tournament is matched on slug and updated in place
 * while it is still a DRAFT; once it has moved on, the script refuses
 * to touch it rather than overwrite a tournament that is taking money.
 * Slots are matched on (date, startHour) and never duplicated.
 *
 *   npx tsx scripts/seed-christmas-tournament.ts --dry-run
 *   npx tsx scripts/seed-christmas-tournament.ts
 *   npx tsx scripts/seed-christmas-tournament.ts --with-slots
 *   npx tsx scripts/seed-christmas-tournament.ts --allow-production   # CI only
 */
import { PrismaClient } from "@prisma/client";
import {
  CUP_ADVANCE_PER_POOL,
  CUP_END,
  CUP_END_HOUR,
  CUP_ENTRY_FEE,
  CUP_MATCH_MINUTES,
  CUP_MAX_OVERS_PER_BOWLER,
  CUP_OVERS_PER_INNINGS,
  CUP_POOL_COUNT,
  CUP_PRIZE_POOL,
  CUP_PRIZE_RUNNER_UP,
  CUP_PRIZE_WINNER,
  CUP_REG_CLOSE,
  CUP_REG_DRIVE_HOUR_IST,
  CUP_REG_OPEN,
  CUP_SQUAD_MAX,
  CUP_SQUAD_MIN,
  CUP_START,
  CUP_START_HOUR,
  CUP_TEAMS_PER_POOL,
  CUP_TOTAL_TEAMS,
  CUP_WICKETS_PER_INNINGS,
  cupDates,
  ist,
  scheduleCapacity,
  totalMatchCount,
} from "../lib/christmas-cup-2026";

const db = new PrismaClient();
const PRODUCTION_ENDPOINT = "ep-dark-hat-ampi5dah";
const DRY_RUN = process.argv.includes("--dry-run");
const WITH_SLOTS = process.argv.includes("--with-slots");

const SLUG = "momentum-christmas-cup-2026";
const NAME = "Momentum Christmas Cup";

/**
 * The cricket full field, looked up by shape rather than by id.
 *
 * CourtConfig ids are cuids minted per environment — staging's full
 * field is `cmn5rkkb1...` and production's is `cmnz34taj...`. A
 * hardcoded id therefore works in exactly one database and dies on a
 * foreign key in the other, which is how this was first written and
 * how it failed.
 */
async function cricketFullField(): Promise<string> {
  const courts = await db.courtConfig.findMany({
    where: { sport: "CRICKET", size: "FULL", isActive: true },
    select: { id: true, label: true },
  });
  if (courts.length === 0) {
    throw new Error(
      "No active CRICKET court with size FULL in this database — cannot block the window."
    );
  }
  if (courts.length > 1) {
    throw new Error(
      `Expected one active full-size cricket court, found ${courts.length}: ` +
        courts.map((c) => `${c.label} (${c.id})`).join(", ")
    );
  }
  return courts[0]!.id;
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

const DESCRIPTION =
  `Five nights of box cricket over Christmas week. Twelve teams, four pools of three, ` +
  `one qualifier from each — then semis and a final. ${CUP_OVERS_PER_INNINGS} overs a side, ` +
  `${CUP_WICKETS_PER_INNINGS} wickets, under lights, 7–10pm from Monday 21 to Friday 25 December.`;

const RULES = `<ul>
<li><strong>Format.</strong> ${CUP_TOTAL_TEAMS} teams in ${CUP_POOL_COUNT} pools of ${CUP_TEAMS_PER_POOL}. Single round-robin inside each pool; the pool winner goes through. Four qualifiers, so two semi-finals and a final — no byes, no third-place match.</li>
<li><strong>Match.</strong> ${CUP_OVERS_PER_INNINGS} overs a side, ${CUP_WICKETS_PER_INNINGS} wickets, maximum ${CUP_MAX_OVERS_PER_BOWLER} overs per bowler. One hour per match.</li>
<li><strong>Squad.</strong> ${CUP_SQUAD_MIN}–${CUP_SQUAD_MAX} players. Only registered players may take the field.</li>
<li><strong>Points.</strong> Win 2, tie 1, loss 0. Ties are split on net run rate, then head-to-head, then run difference, then runs scored.</li>
<li><strong>Timings.</strong> Three matches a night, 7–10pm, Monday 21 to Friday 25 December. Teams report 15 minutes before their slot; a side not ready at the toss forfeits.</li>
<li><strong>Entry.</strong> ${rupees(CUP_ENTRY_FEE)} per team, paid in full to confirm a place. Places are confirmed in payment order.</li>
<li><strong>Prizes.</strong> Winner ${rupees(CUP_PRIZE_WINNER)} and trophy. Runner-up ${rupees(CUP_PRIZE_RUNNER_UP)} and trophy. Trophies for the most runs and the most wickets across the tournament.</li>
<li>The umpire's decision is final. Momentum Arena may adjust the schedule if weather or a walkover requires it.</li>
</ul>`;

/**
 * Winner and runner-up carry the cash; most runs and most wickets are
 * trophy-only. The two individual awards are what `statFields` below
 * exists for — the leaderboard aggregates TournamentPlayerStat rows by
 * those keys, so dropping either key silently removes the award the
 * prize list still advertises.
 */
const PRIZES = [
  { place: "Winner", label: `${rupees(CUP_PRIZE_WINNER)} + Trophy` },
  { place: "Runner-up", label: `${rupees(CUP_PRIZE_RUNNER_UP)} + Trophy` },
  { place: "Most Runs", label: "Trophy" },
  { place: "Most Wickets", label: "Trophy" },
];

const STAT_FIELDS = [
  { key: "runs", label: "Runs" },
  { key: "wickets", label: "Wickets" },
];

/** Everything the wizard would have written, in one object. */
function tournamentData() {
  return {
    name: NAME,
    sport: "CRICKET" as const,
    format: "POOLS_KNOCKOUT" as const,
    description: DESCRIPTION,
    rules: RULES,

    totalTeams: CUP_TOTAL_TEAMS,
    poolCount: CUP_POOL_COUNT,
    teamsPerPool: CUP_TEAMS_PER_POOL,
    advancePerPool: CUP_ADVANCE_PER_POOL,
    thirdPlaceMatch: false,
    bracketSeeding: "OVERALL_RANK" as const,
    membersPerTeamMin: CUP_SQUAD_MIN,
    membersPerTeamMax: CUP_SQUAD_MAX,

    oversPerInnings: CUP_OVERS_PER_INNINGS,
    wicketsPerInnings: CUP_WICKETS_PER_INNINGS,
    maxOversPerBowler: CUP_MAX_OVERS_PER_BOWLER,
    matchDurationMinutes: CUP_MATCH_MINUTES,

    host: "VENUE" as const,
    entryFee: CUP_ENTRY_FEE,
    feeMode: "FULL" as const,
    // Matched to the T10 Cup and the October Cup: a ₹5,100 entry is
    // priced against the prize pool, and a coupon or a points burn on
    // top of it comes straight out of the winner's cheque.
    allowCoupons: false,
    allowRewardPoints: false,
    waitlistEnabled: true,

    regOpenAt: ist(CUP_REG_OPEN, "00:00"),
    regCloseAt: ist(CUP_REG_CLOSE, "23:59"),
    startDate: ist(CUP_START, "19:00"),
    endDate: ist(CUP_END, "22:00"),

    regDriveEnabled: true,
    regDriveHourIST: CUP_REG_DRIVE_HOUR_IST,

    pointsWin: 2,
    pointsDraw: 1,
    pointsLoss: 0,
    tiebreakers: ["NRR", "H2H", "SCORE_DIFF", "SCORE_FOR"],

    statFields: STAT_FIELDS,
    prizePool: CUP_PRIZE_POOL,
    prizes: PRIZES,

    showEntrantCount: false,
    liveScoringEnabled: true,
    liveScreenPlatform: "APP_ONLY" as const,
  };
}

/**
 * Re-check the structure here rather than trusting the constants.
 * structureWarnings() guards the wizard; this script bypasses it, so
 * the same arithmetic has to be re-run or a bad edit to the constants
 * reaches the database unchallenged.
 */
function assertStructure() {
  const problems: string[] = [];
  if (CUP_POOL_COUNT * CUP_TEAMS_PER_POOL !== CUP_TOTAL_TEAMS) {
    problems.push(
      `pools x teams-per-pool (${CUP_POOL_COUNT}x${CUP_TEAMS_PER_POOL}) must equal total teams (${CUP_TOTAL_TEAMS})`
    );
  }
  const qualifiers = CUP_POOL_COUNT * CUP_ADVANCE_PER_POOL;
  if (qualifiers < 2) problems.push("at least 2 teams must qualify");
  if ((qualifiers & (qualifiers - 1)) !== 0) {
    problems.push(`qualifiers (${qualifiers}) is not a power of 2 — the bracket needs byes`);
  }
  if (CUP_SQUAD_MAX * CUP_MAX_OVERS_PER_BOWLER <= CUP_OVERS_PER_INNINGS) {
    problems.push(
      `a full squad can only bowl ${CUP_SQUAD_MAX * CUP_MAX_OVERS_PER_BOWLER} overs — no slack for a ${CUP_OVERS_PER_INNINGS}-over innings`
    );
  }
  if (totalMatchCount() !== scheduleCapacity()) {
    problems.push(
      `${totalMatchCount()} matches do not fit ${scheduleCapacity()} slots (${cupDates().length} evenings)`
    );
  }
  if (problems.length) {
    throw new Error(`REFUSING TO SEED — the structure does not hold:\n  - ${problems.join("\n  - ")}`);
  }
}

async function seedSlots(tournamentId: string): Promise<void> {
  const courtConfigId = await cricketFullField();
  const label = `Tournament: ${NAME} (cricket)`;
  const hours = Array.from(
    { length: CUP_END_HOUR - CUP_START_HOUR },
    (_, i) => CUP_START_HOUR + i
  );

  for (const day of cupDates()) {
    const date = new Date(`${day}T00:00:00Z`);
    const existing = await db.tournamentSlot.findFirst({
      where: { tournamentId, date, startHour: CUP_START_HOUR },
      select: { id: true },
    });
    if (existing) {
      console.log(`  ${day}  slot already present, left alone`);
      continue;
    }

    // Existing bookings are NOT cancelled — a block only stops new
    // ones. Count them so they can be moved by hand.
    const clashes = await db.booking.count({
      where: {
        courtConfigId,
        date,
        status: { in: ["CONFIRMED", "COMPLETED"] },
        slots: { some: { startHour: { in: hours } } },
      },
    });

    if (DRY_RUN) {
      console.log(
        `  ${day}  would block ${CUP_START_HOUR}:00–${CUP_END_HOUR}:00` +
          (clashes ? `  ⚠ ${clashes} booking(s) already in this window` : "")
      );
      continue;
    }

    const blockIds: string[] = [];
    for (const h of hours) {
      const b = await db.slotBlock.create({
        data: {
          courtConfigId,
          date,
          startHour: h,
          reason: label,
          blockedBy: "seed-christmas-tournament",
          sourceType: "TOURNAMENT",
          sourceId: tournamentId,
          sourceLabel: label,
        },
      });
      blockIds.push(b.id);
    }
    await db.tournamentSlot.create({
      data: {
        tournamentId,
        date,
        startHour: CUP_START_HOUR,
        endHour: CUP_END_HOUR,
        courtConfigId,
        label: new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
          weekday: "long",
          timeZone: "UTC",
        }),
        slotBlockIds: blockIds,
      },
    });
    console.log(
      `  ${day}  blocked ${CUP_START_HOUR}:00–${CUP_END_HOUR}:00 (${blockIds.length} hours)` +
        (clashes ? `  ⚠ ${clashes} existing booking(s) left in place — move them by hand` : "")
    );
  }
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url) throw new Error("DATABASE_URL is not set.");
  const isProduction = url.includes(PRODUCTION_ENDPOINT);
  if (isProduction && !DRY_RUN && !process.argv.includes("--allow-production")) {
    throw new Error(
      "REFUSING TO RUN: that is the PRODUCTION branch. Pass --allow-production if you mean it."
    );
  }
  console.log(`database: ${url.match(/@([^/?]+)/)?.[1] ?? "unknown"}`);
  if (DRY_RUN) console.log("DRY RUN — nothing will be written");

  assertStructure();

  const data = tournamentData();
  const existing = await db.tournament.findUnique({
    where: { slug: SLUG },
    select: { id: true, status: true, name: true },
  });

  let id: string;

  if (!existing) {
    if (DRY_RUN) {
      console.log(`\nwould create "${NAME}" (${SLUG}) as DRAFT`);
      id = "(dry-run)";
    } else {
      const t = await db.tournament.create({
        data: { ...data, slug: SLUG, status: "DRAFT" },
      });
      id = t.id;
      console.log(`\ncreated "${NAME}" (${SLUG}) as DRAFT`);
    }
  } else if (existing.status !== "DRAFT") {
    // Past DRAFT it may already have teams and money against it.
    // Rewriting the entry fee or the structure underneath a paid
    // registration is not something a re-run should be able to do.
    throw new Error(
      `REFUSING TO UPDATE: "${existing.name}" is already ${existing.status}, not DRAFT. ` +
        `Edit it in the admin instead.`
    );
  } else {
    id = existing.id;
    if (DRY_RUN) {
      console.log(`\nwould update the existing DRAFT "${existing.name}" (${SLUG})`);
    } else {
      await db.tournament.update({ where: { id }, data });
      console.log(`\nupdated the existing DRAFT "${existing.name}" (${SLUG})`);
    }
  }

  // The campaign copy is generated FROM the tournament's own fields
  // (name, entry fee, prize pool), and draftCampaign bails the moment
  // one item exists — so it has to run after the fields above are
  // final, and it will not refresh copy already written.
  if (!DRY_RUN && id !== "(dry-run)") {
    const { draftCampaign } = await import("../lib/tournament-campaign");
    await draftCampaign(id);
    const items = await db.tournamentCampaignItem.groupBy({
      by: ["recurring"],
      where: { tournamentId: id },
      _count: { _all: true },
    });
    const oneShots = items.find((i) => !i.recurring)?._count._all ?? 0;
    const driveLines = items.find((i) => i.recurring)?._count._all ?? 0;
    console.log(
      `campaign: ${oneShots} milestone message(s), ${driveLines} registration-drive line(s)`
    );
    if (driveLines === 0) {
      console.log(
        "  ⚠ no drive lines — the drive would refuse with 'every line is switched off'"
      );
    }
  }

  console.log(`
  ${CUP_TOTAL_TEAMS} teams · ${CUP_POOL_COUNT} pools of ${CUP_TEAMS_PER_POOL} · ${CUP_ADVANCE_PER_POOL} through each
  ${totalMatchCount()} matches in ${scheduleCapacity()} slots — ${cupDates().length} nights x 3
  ${CUP_START} to ${CUP_END}, ${CUP_START_HOUR}:00–${CUP_END_HOUR}:00 IST
  entry ${rupees(CUP_ENTRY_FEE)} · winner ${rupees(CUP_PRIZE_WINNER)} · runner-up ${rupees(CUP_PRIZE_RUNNER_UP)}
  trophies: winner, runner-up, most runs, most wickets
  registration ${CUP_REG_OPEN} to ${CUP_REG_CLOSE}
  daily drive ${CUP_REG_DRIVE_HOUR_IST}:00 IST — armed, silent until status is REG_OPEN`);

  if (WITH_SLOTS) {
    console.log(`\nslots — blocking the booking grid:`);
    if (id === "(dry-run)") {
      for (const day of cupDates()) {
        console.log(`  ${day}  would block ${CUP_START_HOUR}:00–${CUP_END_HOUR}:00`);
      }
    } else {
      await seedSlots(id);
    }
  } else {
    console.log(
      `\nslots: NOT created. 7–10pm on those five dates stays on public sale.\n` +
        `       Re-run with --with-slots to block them (15 peak hours).`
    );
  }

  console.log(`
next: the tournament is a DRAFT, so it is invisible and sends nothing.
      Move it DRAFT → PUBLISHED → REG_OPEN in the admin to open
      registration; the REG_OPEN milestone push fires on that
      transition and the daily drive starts at ${CUP_REG_DRIVE_HOUR_IST}:00 IST the same day.`);
}

main()
  .catch((e) => {
    console.error(`\n${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
