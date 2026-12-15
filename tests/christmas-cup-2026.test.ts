/**
 * Momentum Christmas Cup 2026 — the arithmetic the calendar depends on.
 *
 * The load-bearing assertion is `fits the window exactly`. Nothing else
 * in this repo checks that a tournament's structure and its playing
 * window agree: the fixture generator will happily produce 16 matches
 * for a schedule with room for 15 and leave the overflow unscheduled,
 * and the admin would find out on the night.
 */
import test from "node:test";
import assert from "node:assert/strict";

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
  CUP_START,
  CUP_START_HOUR,
  CUP_TEAMS_PER_POOL,
  CUP_TOTAL_TEAMS,
  cupDates,
  ist,
  knockoutMatchCount,
  matchesPerEvening,
  poolMatchCount,
  scheduleCapacity,
  totalMatchCount,
} from "../lib/christmas-cup-2026";

test("the draw is 12 teams in 4 pools of 3", () => {
  assert.equal(CUP_POOL_COUNT * CUP_TEAMS_PER_POOL, CUP_TOTAL_TEAMS);
});

test("qualifiers are a power of two, so the bracket takes no byes", () => {
  const q = CUP_POOL_COUNT * CUP_ADVANCE_PER_POOL;
  assert.equal(q, 4);
  assert.equal(q & (q - 1), 0);
});

test("the tournament is 15 matches", () => {
  assert.equal(poolMatchCount(), 12);
  assert.equal(knockoutMatchCount(), 3);
  assert.equal(totalMatchCount(), 15);
});

test("fits the window exactly — five evenings of three", () => {
  assert.equal(cupDates().length, 5);
  assert.equal(matchesPerEvening(), 3);
  assert.equal(scheduleCapacity(), 15);
  // The one that matters: structure and calendar must agree. A
  // third-place match, a fifth pool or a 90-minute match all break it.
  assert.equal(totalMatchCount(), scheduleCapacity());
});

test("play dates are Monday to Friday", () => {
  const days = cupDates().map((d) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", {
      weekday: "long",
      timeZone: "UTC",
    })
  );
  assert.deepEqual(days, [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
  ]);
  assert.equal(cupDates()[0], CUP_START);
  assert.equal(cupDates()[4], CUP_END);
});

test("registration closes before the first ball, with room to seed the draw", () => {
  const close = ist(CUP_REG_CLOSE, "23:59");
  const first = ist(CUP_START, "19:00");
  assert.ok(close < first, "registration must close before play starts");
  const days = (first.getTime() - close.getTime()) / 86_400_000;
  assert.ok(days >= 4, `only ${days.toFixed(1)} days to draw the pools`);
  assert.ok(ist(CUP_REG_OPEN, "00:00") < close, "reg opens before it closes");
});

test("the window is 7–10pm", () => {
  assert.equal(CUP_START_HOUR, 19);
  assert.equal(CUP_END_HOUR, 22);
  assert.equal(CUP_MATCH_MINUTES, 60);
});

test("prize pool is the sum of the two cash prizes", () => {
  assert.equal(CUP_PRIZE_WINNER, 21000);
  assert.equal(CUP_PRIZE_RUNNER_UP, 11000);
  assert.equal(CUP_PRIZE_POOL, 32000);
});

test("entry fees cover the prize money", () => {
  const gate = CUP_ENTRY_FEE * CUP_TOTAL_TEAMS;
  assert.equal(gate, 61200);
  assert.ok(
    gate > CUP_PRIZE_POOL,
    `a full draw takes ₹${gate} against ₹${CUP_PRIZE_POOL} in prizes`
  );
});

test("a full squad can bowl the innings out", () => {
  // Mirrors structureWarnings() in lib/tournament-config.ts: capacity
  // must EXCEED the innings, not merely equal it, or a perfect bowling
  // rotation is the only legal one.
  const capacity = CUP_SQUAD_MAX * CUP_MAX_OVERS_PER_BOWLER;
  assert.ok(
    capacity > CUP_OVERS_PER_INNINGS,
    `${CUP_SQUAD_MAX} x ${CUP_MAX_OVERS_PER_BOWLER} = ${capacity} overs for a ${CUP_OVERS_PER_INNINGS}-over innings`
  );
});

test("the reg drive sends in the afternoon, clear of the 19:00 daily push", () => {
  assert.ok(
    CUP_REG_DRIVE_HOUR_IST >= 12 && CUP_REG_DRIVE_HOUR_IST < 17,
    "afternoon"
  );
  // 19 is both DailyPushSettings.sendHourIST in production and the
  // regDriveHourIST column default, so leaving the default would put
  // two automated pushes in the same hour.
  assert.notEqual(CUP_REG_DRIVE_HOUR_IST, 19);
  // Quiet hours are 22:00–08:00; an afternoon hour is nowhere near,
  // but assert it so a later edit cannot silence the drive entirely.
  assert.ok(CUP_REG_DRIVE_HOUR_IST < 22 && CUP_REG_DRIVE_HOUR_IST >= 8);
});
