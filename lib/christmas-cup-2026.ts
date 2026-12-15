/**
 * Momentum Christmas Cup 2026 — the one place the numbers live.
 *
 * The seeder, the tests and the campaign copy all read from here, so
 * the entry fee on the public page cannot drift from the entry fee the
 * checkout charges, and the match count the fixtures generate cannot
 * drift from the match count the schedule has room for.
 *
 * ── WHY THE STRUCTURE IS FIXED, NOT A PREFERENCE ─────────────────────
 * 12 teams / 4 pools / 3 per pool / 1 qualifier is not one option among
 * several — it is the only shape that produces exactly 15 matches, and
 * 15 is what the venue sold:
 *
 *   pools     4 pools x C(3,2) = 4 x 3  = 12
 *   knockout  2 semis + 1 final         =  3
 *                                        ---
 *                                         15
 *
 * and 15 is exactly five evenings x three one-hour matches in the
 * 7–10pm window. Change any one of those numbers and the tournament no
 * longer fits its own calendar. A third-place match would make 16 and
 * needs a sixth evening, which is why `thirdPlaceMatch` is false and
 * why that is a structural fact rather than a taste.
 *
 * Four qualifiers is also a power of two, so the bracket takes no byes.
 */

/** Play dates, IST calendar days. Monday to Friday. */
export const CUP_START = "2026-12-21";
export const CUP_END = "2026-12-25";

/** Registration window, IST. */
export const CUP_REG_OPEN = "2026-12-04";
export const CUP_REG_CLOSE = "2026-12-16";

/** Nightly window, 24h IST. `CUP_END_HOUR` is exclusive: 22 = 10pm. */
export const CUP_START_HOUR = 19;
export const CUP_END_HOUR = 22;
export const CUP_MATCH_MINUTES = 60;

// Structure
export const CUP_TOTAL_TEAMS = 12;
export const CUP_POOL_COUNT = 4;
export const CUP_TEAMS_PER_POOL = 3;
export const CUP_ADVANCE_PER_POOL = 1;

// Money, rupees
export const CUP_ENTRY_FEE = 5100;
export const CUP_PRIZE_WINNER = 21000;
export const CUP_PRIZE_RUNNER_UP = 11000;
export const CUP_PRIZE_POOL = CUP_PRIZE_WINNER + CUP_PRIZE_RUNNER_UP;

/**
 * Cricket playing conditions, carried over from the Momentum T10 Cup
 * and the October Cup, which ran this identical 12-team shape. Keeping
 * them identical is the point: a captain who played September knows
 * the format without reading it again.
 */
export const CUP_OVERS_PER_INNINGS = 10;
export const CUP_WICKETS_PER_INNINGS = 8;
export const CUP_MAX_OVERS_PER_BOWLER = 3;
export const CUP_SQUAD_MIN = 8;
export const CUP_SQUAD_MAX = 10;

/**
 * IST hour the daily "register your team" drive sends.
 *
 * The venue asked for the afternoon. 16:00 is also the first choice
 * that is SAFE: `DailyPushSettings.sendHourIST` is 19 in production,
 * and `Tournament.regDriveHourIST` defaults to 19 as well — so a
 * tournament left on the default has its drive landing in the same
 * hour as the everyday push, which is the one thing the schema comment
 * on that column says the default exists to avoid. (That comment says
 * the daily push sits at 15:00. It does not, and has not for some
 * time.) Anything in the afternoon is clear of it; 16:00 catches people
 * while the evening is still being planned.
 *
 * There is no admin UI for this column — nothing in app/, actions/ or
 * components/ writes it. It is set here at creation and can only be
 * changed by another script.
 */
export const CUP_REG_DRIVE_HOUR_IST = 16;

/** Matches in each stage, derived rather than typed twice. */
export function poolMatchCount(): number {
  const perPool = (CUP_TEAMS_PER_POOL * (CUP_TEAMS_PER_POOL - 1)) / 2;
  return perPool * CUP_POOL_COUNT;
}

export function knockoutMatchCount(): number {
  const qualifiers = CUP_POOL_COUNT * CUP_ADVANCE_PER_POOL;
  // A bye-free bracket of N plays N-1 matches. No third-place match.
  return qualifiers - 1;
}

export function totalMatchCount(): number {
  return poolMatchCount() + knockoutMatchCount();
}

/** The play dates, as IST calendar day strings. */
export function cupDates(): string[] {
  const out: string[] = [];
  const end = new Date(`${CUP_END}T00:00:00Z`).getTime();
  for (
    let t = new Date(`${CUP_START}T00:00:00Z`).getTime();
    t <= end;
    t += 86_400_000
  ) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Matches one evening has room for. */
export function matchesPerEvening(): number {
  return Math.floor(((CUP_END_HOUR - CUP_START_HOUR) * 60) / CUP_MATCH_MINUTES);
}

/** Capacity across the whole window. */
export function scheduleCapacity(): number {
  return cupDates().length * matchesPerEvening();
}

/** An IST wall-clock time as a real instant. */
export function ist(day: string, time: string): Date {
  return new Date(`${day}T${time}+05:30`);
}
