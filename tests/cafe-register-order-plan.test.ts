/**
 * Filing a confirmed register page as orders.
 *
 * The money must be identical whichever way it is filed — every order
 * is priced from the menu, so merging lines moves no rupees. These
 * pin that, and pin the one case where "a single order" honestly
 * cannot be a single order.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { describePlan, planRegisterOrders, type PlanRow } from "../lib/cafe-register/order-plan";

const row = (
  index: number,
  cafeItemId: string,
  qty: number,
  // Takes PlanRow's own payment type rather than restating it, so
  // adding an outcome to the reader cannot leave this helper behind.
  payment: PlanRow["payment"] = "CASH",
): PlanRow => ({ index, cafeItemId, qty, payment });

/** A quiet cash page: two Thums Up and a water bottle. */
const quiet = [row(0, "thums", 1), row(1, "thums", 1), row(2, "water", 1)];

test("per row: the page is filed exactly as it was written", () => {
  const plan = planRegisterOrders(quiet, "per-row");
  assert.equal(plan.length, 3, "three sales, three orders");
  assert.deepEqual(
    plan.map((p) => p.items),
    [
      [{ cafeItemId: "thums", quantity: 1 }],
      [{ cafeItemId: "thums", quantity: 1 }],
      [{ cafeItemId: "water", quantity: 1 }],
    ],
  );
});

test("combined: one order for the page, repeats merged into a quantity", () => {
  const plan = planRegisterOrders(quiet, "combined");
  assert.equal(plan.length, 1);
  // Two separate Thums Up lines become x2. That is what the quantity
  // column is for, and an order holding the same item twice is not a
  // useful record of a day.
  assert.deepEqual(plan[0].items, [
    { cafeItemId: "thums", quantity: 2 },
    { cafeItemId: "water", quantity: 1 },
  ]);
  assert.equal(plan[0].rows.length, 3, "all three rows still feed the learning");
});

test("the same goods either way — filing changes no money", () => {
  // The invariant that makes this a safe choice to offer at all.
  const units = (plan: { items: { cafeItemId: string; quantity: number }[] }[]) => {
    const total = new Map<string, number>();
    for (const o of plan) {
      for (const i of o.items) total.set(i.cafeItemId, (total.get(i.cafeItemId) ?? 0) + i.quantity);
    }
    return [...total.entries()].sort();
  };
  const busy = [
    row(0, "water", 1), row(1, "water", 3), row(2, "lays", 1, "UPI_QR"),
    row(3, "maggi", 2), row(4, "water", 1, "UPI_QR"),
  ];
  assert.deepEqual(
    units(planRegisterOrders(busy, "per-row")),
    units(planRegisterOrders(busy, "combined")),
  );
});

test("a mixed page cannot honestly be one order", () => {
  // An order carries ONE payment method. Forcing a cash-and-online
  // page into a single order would have to relabel sales that were
  // paid the other way, which lies about how the money arrived.
  const mixed = [row(0, "water", 1, "CASH"), row(1, "lays", 1, "UPI_QR"), row(2, "water", 2, "CASH")];
  const plan = planRegisterOrders(mixed, "combined");
  assert.equal(plan.length, 2, "one per payment method, not one overall");

  const cash = plan.find((p) => p.payment === "CASH")!;
  const upi = plan.find((p) => p.payment === "UPI_QR")!;
  assert.deepEqual(cash.items, [{ cafeItemId: "water", quantity: 3 }]);
  assert.deepEqual(upi.items, [{ cafeItemId: "lays", quantity: 1 }]);
  // And no sale is quietly dropped or moved.
  assert.equal(cash.rows.length + upi.rows.length, mixed.length);
});

test("orders come out in the order the page was written", () => {
  const plan = planRegisterOrders(
    [row(0, "a", 1, "UPI_QR"), row(1, "b", 1, "CASH")],
    "combined",
  );
  assert.equal(plan[0].payment, "UPI_QR", "the first line's method comes first");
});

test("the button says what will happen, including when it is not one", () => {
  assert.equal(describePlan(3, "per-row"), "Create 3 orders");
  assert.equal(describePlan(1, "per-row"), "Create 1 order");
  assert.equal(describePlan(1, "combined"), "Create 1 order for the page");
  // The case that would otherwise look like the setting was ignored.
  assert.equal(describePlan(2, "combined"), "Create 2 orders — one per payment method");
  assert.equal(describePlan(0, "combined"), "Nothing to create");
});

test("an empty page plans nothing, either way", () => {
  assert.deepEqual(planRegisterOrders([], "combined"), []);
  assert.deepEqual(planRegisterOrders([], "per-row"), []);
});

// ---------------------------------------------------------------------------
// Rows nobody paid for.
// ---------------------------------------------------------------------------

test("unpaid rows group on their own, never folded into a paid order", () => {
  // The failure this guards against is silent and expensive: an unpaid
  // sale swept into the cash order records money the till never took,
  // and the debt disappears.
  const rows = [
    row(0, "water", 1, "CASH"),
    row(1, "lays", 1, "UNPAID"),
    row(2, "water", 2, "UNPAID"),
    row(3, "maggi", 1, "CASH"),
  ];
  const plan = planRegisterOrders(rows, "combined");
  assert.equal(plan.length, 2, "one paid order, one owed");

  const owed = plan.find((p) => p.payment === "UNPAID")!;
  const cash = plan.find((p) => p.payment === "CASH")!;
  assert.deepEqual(owed.items, [
    { cafeItemId: "lays", quantity: 1 },
    { cafeItemId: "water", quantity: 2 },
  ]);
  assert.deepEqual(cash.items, [
    { cafeItemId: "water", quantity: 1 },
    { cafeItemId: "maggi", quantity: 1 },
  ]);
  // The water appears in both, and must NOT have been merged across
  // them — one bottle was paid for and two were not.
  assert.equal(
    owed.items.find((i) => i.cafeItemId === "water")!.quantity +
      cash.items.find((i) => i.cafeItemId === "water")!.quantity,
    3,
  );
});

test("per row, an unpaid line stays its own debt", () => {
  const plan = planRegisterOrders([row(0, "water", 1, "UNPAID")], "per-row");
  assert.equal(plan.length, 1);
  assert.equal(plan[0].payment, "UNPAID");
});

test("a page where nothing was paid is still filed", () => {
  // Not an error state. It is a page of sales on credit, and the
  // orders have to exist for the money to be chaseable at all.
  const plan = planRegisterOrders(
    [row(0, "water", 1, "UNPAID"), row(1, "water", 1, "UNPAID")],
    "combined",
  );
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0].items, [{ cafeItemId: "water", quantity: 2 }]);
});
