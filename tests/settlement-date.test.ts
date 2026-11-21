/**
 * The date on a venue-side collection (lib/settlement-date.ts).
 *
 * This parser decides which IST day a rupee lands in on the collections
 * report, from a string someone typed at a counter. Everything below is
 * about the IST shift, because that is where the mistakes are: a date
 * stored at IST midnight is 18:30 UTC the day BEFORE, and would file
 * Tuesday's cash under Monday for every report that buckets by
 * `receivedAt + 330 minutes`.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { parseReceivedAt, istDayString } from "../lib/settlement-date";

/** 18 Nov 2026, 21:00 IST — i.e. 15:30 UTC, safely mid-IST-day. */
const NOW = new Date("2026-11-18T15:30:00Z");
/** 18 Nov 2026, 00:30 IST — the window where UTC is still the 17th. */
const JUST_AFTER_IST_MIDNIGHT = new Date("2026-11-17T19:00:00Z");

function ok(r: ReturnType<typeof parseReceivedAt>) {
  assert.equal(r.ok, true, r.ok ? "" : r.error);
  if (!r.ok) throw new Error("unreachable");
  return r;
}

test("an omitted date means now, exactly as before the field existed", () => {
  for (const input of [undefined, null, "", "   "]) {
    const r = ok(parseReceivedAt(input, { now: NOW }));
    assert.equal(r.date.getTime(), NOW.getTime());
    assert.equal(r.backdated, false);
  }
});

test("today keeps the clock time so same-day instalments stay ordered", () => {
  // Two collections an hour apart must not both land on midnight, or
  // the ledger loses the order they were taken in.
  const r = ok(parseReceivedAt("2026-11-18", { now: NOW }));
  assert.equal(r.date.getTime(), NOW.getTime());
  assert.equal(r.backdated, false);
});

test("a back-date lands on the intended IST day, not the one before", () => {
  // The whole point. 00:00 UTC is 05:30 IST the same morning; IST
  // midnight would have been 18:30 UTC on the 13th.
  const r = ok(parseReceivedAt("2026-11-14", { now: NOW }));
  assert.equal(r.date.toISOString(), "2026-11-14T00:00:00.000Z");
  assert.equal(istDayString(r.date), "2026-11-14");
  assert.equal(r.backdated, true);
});

test("'today' is the IST day, even while UTC is still on yesterday", () => {
  // 00:30 IST on the 18th. A parser working in UTC would call the 18th
  // the future and refuse the only date the staff could sensibly pick.
  const r = ok(parseReceivedAt("2026-11-18", { now: JUST_AFTER_IST_MIDNIGHT }));
  assert.equal(r.date.getTime(), JUST_AFTER_IST_MIDNIGHT.getTime());
  assert.equal(r.backdated, false);
  // And the 17th is still a legitimate back-date from there.
  assert.equal(ok(parseReceivedAt("2026-11-17", { now: JUST_AFTER_IST_MIDNIGHT })).backdated, true);
});

test("a future date is refused", () => {
  for (const day of ["2026-11-19", "2027-01-01"]) {
    const r = parseReceivedAt(day, { now: NOW });
    assert.equal(r.ok, false);
  }
});

test("the last IST moment of a day still accepts that day", () => {
  // 23:59 IST on the 18th is 18:29 UTC. Boundary, because an off-by-one
  // here rejects the correct date for half an hour every night.
  const r = ok(parseReceivedAt("2026-11-18", { now: new Date("2026-11-18T18:29:00Z") }));
  assert.equal(r.backdated, false);
});

test("garbage and impossible dates are refused, not coerced", () => {
  for (const day of ["18-11-2026", "2026/11/18", "14 Nov", "2026-11", "yesterday", "2026-02-30", "2026-13-01"]) {
    assert.equal(parseReceivedAt(day, { now: NOW }).ok, false, day);
  }
});

test("notBefore refuses money that arrived before the thing it pays for", () => {
  const created = new Date("2026-11-15T10:00:00Z");
  assert.equal(parseReceivedAt("2026-11-14", { now: NOW, notBefore: created }).ok, false);
  assert.equal(ok(parseReceivedAt("2026-11-15", { now: NOW, notBefore: created })).backdated, true);
});

test("notBefore compares IST days, not instants", () => {
  // A booking made at 20:00 IST on the 15th (14:30 UTC) can legitimately
  // be settled "on the 15th" — which stores 05:30 IST, an instant that
  // is EARLIER than the booking. Comparing instants would reject it.
  const created = new Date("2026-11-15T14:30:00Z");
  const r = ok(parseReceivedAt("2026-11-15", { now: NOW, notBefore: created }));
  assert.ok(r.date.getTime() < created.getTime());
  assert.equal(istDayString(r.date), istDayString(created));
});

test("the notBefore message is the caller's, so it can name the thing", () => {
  const r = parseReceivedAt("2020-01-01", {
    now: NOW,
    notBefore: NOW,
    notBeforeError: "That is before the booking was made",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "That is before the booking was made");
});

test("istDayString crosses at 00:00 IST, not at 00:00 UTC", () => {
  assert.equal(istDayString(new Date("2026-11-17T18:29:59Z")), "2026-11-17");
  assert.equal(istDayString(new Date("2026-11-17T18:30:00Z")), "2026-11-18");
});
