/**
 * The order book's conventions, pinned.
 *
 * These are not invented rules — each one was read off real pages, so
 * each test names the page behaviour it protects. The cases that matter
 * most are the ones where the obvious reading is wrong.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  normaliseWritten,
  resolveShorthand,
  stripRowTags,
  type MenuRow,
} from "../lib/cafe-register/shorthand";
import { MENU_SNAPSHOT } from "../scripts/data/cafe-menu-snapshot";

const MENU: MenuRow[] = MENU_SNAPSHOT.filter((m) => m.isAvailable).map((m, i) => ({
  id: `item-${i}`,
  name: m.name,
  price: m.price,
}));

const resolve = (written: string, unitPrice: number | null) =>
  resolveShorthand(written, unitPrice, MENU);

test("the trailing tag is not part of the item", () => {
  // Seen on real pages as (P), (C), (CC), (CP), (F), (CF).
  assert.equal(stripRowTags("W.B (CC)"), "W.B");
  assert.equal(stripRowTags("Plain Maggie (CP)"), "Plain Maggie");
  // Written in a hurry and never closed, which is common.
  assert.equal(stripRowTags("W.B (CP"), "W.B");
  // And sometimes a Devanagari word — a customer, not an item.
  assert.equal(stripRowTags("W.B कमेटी"), "W.B");
  assert.equal(normaliseWritten("W.B (CC)"), "wb");
});

test("a bracket that is part of the order is left alone", () => {
  // The rule is deliberately narrow: a SHORT trailing code. A longer
  // parenthetical is far likelier to be what was actually ordered.
  assert.equal(stripRowTags("Cold drink (250ml)"), "Cold drink (250ml)");
});

test("the shop's shorthand resolves to the menu", () => {
  for (const [written, price, expected] of [
    ["W.B", 20, "Water Bottle"],
    ["WB", 20, "Water Bottle"],
    ["B. Maggi", 70, "Butter Maggi"],
    ["B. Maggie", 70, "Butter Maggi"],
    ["Plain Maggie", 50, "Plain Maggi"],
    ["Curls Chip", 60, "Curls"],
    ["Natkhat Chip", 60, "Natkhat"],
    ["Banta", 10, "Banta Jeera"],
    ["Burger Cheese", 100, "Cheese Burger"],
  ] as const) {
    const got = resolve(written, price);
    assert.ok(got.ok, `"${written}" should resolve: ${got.ok ? "" : got.reason}`);
    assert.equal(got.item.name, expected, `"${written}" at ₹${price}`);
  }
});

test('"Coke" on the page is Coca Cola, not the item called Coke', () => {
  // The expensive trap. The staff write "Coke" for the ₹20 Coca Cola,
  // while the menu also carries a different row literally named "Coke"
  // at ₹40. Matching the written word against menu names directly
  // takes this one for twice the money, every time, silently.
  const cheap = resolve("Coke", 20);
  assert.ok(cheap.ok);
  assert.equal(cheap.item.name, "Coca Cola");
  assert.equal(cheap.item.price, 20);

  // And the figure on the page still wins when it says otherwise.
  const dear = resolve("Coke", 40);
  assert.ok(dear.ok);
  assert.equal(dear.item.name, "Coke");
});

test("the price on the page beats the rule's own hint", () => {
  // "Chips" is written for four different packets. A rule pinning it
  // to one name plus a price hint resolved a line reading 48 to the
  // ₹47 Chips instead of Lays Chips — the hint overrode the figure
  // actually written down. This is that regression.
  const lays = resolve("Chips", 48);
  assert.ok(lays.ok, "Chips at ₹48 should resolve");
  assert.equal(lays.item.name, "Lays Chips");

  const plain = resolve("Chips", 47);
  assert.ok(plain.ok);
  assert.equal(plain.item.name, "Chips");
});

test("one name at several prices is settled by the price", () => {
  // Thums Up is on the menu at 20, 50 and 85 (and at 40, retired).
  for (const price of [20, 50, 85]) {
    const got = resolve("Thums Up", price);
    assert.ok(got.ok, `Thums Up at ₹${price} should resolve`);
    assert.equal(got.item.price, price);
    assert.equal(got.item.name, "Thums Up");
  }
  // And the can is its own item, which must not be swallowed by the
  // shorter "Thums Up" rule.
  const can = resolve("Thums UP Can", 50);
  assert.ok(can.ok);
  assert.equal(can.item.name, "Thums Up Can");
});

test("a genuinely ambiguous line is refused, never guessed", () => {
  // "Chips" against ₹60 is both Curls and Natkhat. There is no way to
  // tell, and a wrong label does not merely fail to help: it teaches
  // the matcher that one item's handwriting belongs to another, and
  // every later page inherits it.
  const got = resolve("Chips", 60);
  assert.equal(got.ok, false);
  assert.ok(!got.ok && got.candidates.length === 2, "both candidates are reported");
  assert.deepEqual(
    !got.ok && got.candidates.map((c) => c.name).sort(),
    ["Curls", "Natkhat"],
  );
});

test("handwriting with no rule is refused rather than approximated", () => {
  const got = resolve("Zibber Zabber", 50);
  assert.equal(got.ok, false);
  assert.match(!got.ok ? got.reason : "", /no rule/);
});

test("a price the menu cannot produce is refused", () => {
  // Protects against the line total being used where a unit price
  // belongs: 3 water bottles at ₹60 is ₹20 each, and ₹60 itself buys
  // no water bottle at all.
  const got = resolve("W.B", 60);
  assert.equal(got.ok, false);
});
