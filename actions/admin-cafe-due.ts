"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";
import { parseReceivedAt } from "@/lib/settlement-date";
import { resolveSettlementEdit } from "@/lib/cafe-capture";
import { istDateKey } from "@/lib/ist";
import type { Prisma } from "@prisma/client";

/**
 * Part-paid cafe orders and their catch-up payments.
 *
 * The counter rings up ₹100, the customer hands over ₹20 cash + ₹50 UPI and
 * says they'll bring the rest tomorrow. CafePayment holds what was taken at
 * the counter (status PARTIAL); each later instalment is a
 * CafeOrderSettlement row carrying its OWN date, because cafe revenue is
 * cash-basis and tomorrow's ₹30 must book to tomorrow.
 *
 * The outstanding figure is always DERIVED — order total minus everything
 * captured — never stored. A stored balance is a second source of truth
 * that drifts the first time an order is edited.
 */

/**
 * The audit log stores the admin's username, and `requireAdmin`
 * returns an identity without one. Same two-step as
 * `requireCafeAdminWithDetails` in actions/admin-cafe-orders.ts —
 * duplicated rather than shared because importing between two
 * "use server" modules to save four lines is how a circular import
 * gets built.
 */
async function requireCafeAdminWithDetails() {
  const user = await requireAdmin("MANAGE_CAFE_ORDERS");
  const adminUser = await db.adminUser.findUnique({
    where: { id: user.id },
    select: { id: true, username: true },
  });
  if (!adminUser) throw new Error("Admin user not found");
  return adminUser;
}

export interface CafeDueSummary {
  orderId: string;
  orderNumber: string;
  totalAmount: number;
  /** Taken at the counter (CafePayment.amount when PARTIAL/COMPLETED). */
  collectedAtCounter: number;
  /** Sum of later instalments. */
  collectedLater: number;
  /** total − collected, floored at 0. */
  dueAmount: number;
  settlements: {
    id: string;
    amount: number;
    cashAmount: number;
    upiAmount: number;
    method: string;
    receivedAt: Date;
    note: string | null;
  }[];
}

/** Money captured on an order so far, from both sources. */
function capturedFrom(
  payment: { status: string; amount: number } | null,
  settlements: { amount: number }[],
): { counter: number; later: number } {
  // PENDING means nothing has been taken yet — it is the expected amount,
  // not a receipt. REFUNDED/FAILED likewise contribute nothing.
  const counter =
    payment && (payment.status === "COMPLETED" || payment.status === "PARTIAL")
      ? payment.amount
      : 0;
  return { counter, later: settlements.reduce((sum, s) => sum + s.amount, 0) };
}

export async function getCafeOrderDue(orderId: string): Promise<CafeDueSummary | null> {
  await requireAdmin("MANAGE_CAFE_ORDERS");
  const order = await db.cafeOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      orderNumber: true,
      totalAmount: true,
      payment: { select: { status: true, amount: true } },
      settlements: {
        orderBy: { receivedAt: "asc" },
        select: {
          id: true,
          amount: true,
          cashAmount: true,
          upiAmount: true,
          method: true,
          receivedAt: true,
          note: true,
        },
      },
    },
  });
  if (!order) return null;

  const { counter, later } = capturedFrom(order.payment, order.settlements);
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    totalAmount: order.totalAmount,
    collectedAtCounter: counter,
    collectedLater: later,
    dueAmount: Math.max(0, round2(order.totalAmount - counter - later)),
    settlements: order.settlements,
  };
}

/** Rupee amounts are Float; keep arithmetic from producing 29.999999996. */
function round2(n: number) {
  return Math.round(n * 100) / 100;
}

/**
 * Record a catch-up payment. Cash, UPI, or a split of both — the same shape
 * as the counter, because a customer settling a balance can split it too.
 */
export async function settleCafeOrderDue(input: {
  orderId: string;
  cashAmount: number;
  upiAmount: number;
  /** Date-only string. Defaults to today when omitted. */
  receivedAt?: string;
  note?: string;
}): Promise<{ success: true; dueAmount: number } | { success: false; error: string }> {
  const admin = await requireAdmin("MANAGE_CAFE_ORDERS");

  const cash = Math.max(0, round2(input.cashAmount || 0));
  const upi = Math.max(0, round2(input.upiAmount || 0));
  const amount = round2(cash + upi);
  if (amount <= 0) {
    return { success: false, error: "Enter a cash or UPI amount" };
  }

  const order = await db.cafeOrder.findUnique({
    where: { id: input.orderId },
    select: {
      id: true,
      totalAmount: true,
      payment: { select: { id: true, status: true, amount: true } },
      settlements: { select: { amount: true } },
    },
  });
  if (!order) return { success: false, error: "Order not found" };

  const { counter, later } = capturedFrom(order.payment, order.settlements);
  const due = round2(order.totalAmount - counter - later);
  if (due <= 0.01) {
    return { success: false, error: "This order is already fully paid" };
  }
  // Refuse to take more than is owed: an overpayment here would make
  // captured exceed the order total and quietly inflate cafe revenue.
  if (amount - due > 0.01) {
    return { success: false, error: `That is more than the ₹${due} outstanding` };
  }

  // Shared with the booking ledger so both read a counter-entered date
  // the same way: IST day, no future dates, and today keeps its clock
  // time so same-day instalments stay in order.
  const parsedDate = parseReceivedAt(input.receivedAt);
  if (!parsedDate.ok) return { success: false, error: parsedDate.error };
  const receivedAt = parsedDate.date;

  const remaining = round2(due - amount);

  await db.$transaction(async (tx) => {
    await tx.cafeOrderSettlement.create({
      data: {
        orderId: order.id,
        amount,
        cashAmount: cash,
        upiAmount: upi,
        method: upi > cash ? "UPI_QR" : "CASH",
        receivedAt,
        note: input.note?.trim() || null,
        recordedBy: admin.id,
      },
    });
    // Flip the counter payment to COMPLETED once nothing is outstanding, so
    // the order stops reading as part-paid everywhere. Its amount and
    // confirmedAt are deliberately NOT touched — that row is the receipt
    // for what was taken at the counter, on the day it was taken.
    if (remaining <= 0.01 && order.payment) {
      await tx.cafePayment.update({
        where: { id: order.payment.id },
        data: { status: "COMPLETED" },
      });
    }
  });

  revalidatePath("/admin/cafe/orders");
  revalidatePath(`/admin/cafe/orders/${order.id}`);
  return { success: true, dueAmount: Math.max(0, remaining) };
}

/**
 * Re-point the counter payment's status at what the money now says.
 *
 * Every write that changes how much has been captured has to run this,
 * or an order says COMPLETED while owing ₹160 (or sits PARTIAL after
 * the balance is in). Only ever moves between PARTIAL and COMPLETED:
 * REFUNDED and FAILED are statements about the transaction that no
 * amount of arithmetic should overturn, and a PENDING counter row on
 * a pay-later order is already how that case is modelled.
 */
async function reconcilePaymentStatus(
  tx: Prisma.TransactionClient,
  orderId: string,
) {
  const order = await tx.cafeOrder.findUnique({
    where: { id: orderId },
    select: {
      totalAmount: true,
      payment: { select: { id: true, status: true, amount: true } },
      settlements: { select: { amount: true } },
    },
  });
  if (!order?.payment) return;
  if (order.payment.status === "REFUNDED" || order.payment.status === "FAILED") {
    return;
  }

  const { counter, later } = capturedFrom(order.payment, order.settlements);
  const due = round2(order.totalAmount - counter - later);
  const next = due <= 0.01 ? "COMPLETED" : "PARTIAL";
  if (next !== order.payment.status) {
    await tx.cafePayment.update({
      where: { id: order.payment.id },
      data: { status: next },
    });
  }
}

/**
 * Correct an instalment that was recorded wrong — the amount, how it
 * was tendered, the day it arrived, or the note.
 *
 * Until now this was the one piece of cafe money with no correction
 * path: a balance entered on the wrong day stayed on the wrong day,
 * and the only fix was the database. Cafe revenue is cash-basis, so a
 * wrong date is a wrong number in two days' takings.
 *
 * `receivedAt` goes through the shared parser (`lib/settlement-date.ts`)
 * so a corrected date obeys exactly the rules a newly-recorded one
 * does: IST day, no future, and today keeps its clock time so two
 * instalments taken an hour apart keep their order.
 */
export async function updateCafeSettlement(input: {
  settlementId: string;
  cashAmount: number;
  upiAmount: number;
  /** Date-only string. Omit to leave the recorded date alone. */
  receivedAt?: string;
  note?: string;
}): Promise<
  { success: true; dueAmount: number } | { success: false; error: string }
> {
  const admin = await requireCafeAdminWithDetails();

  const settlement = await db.cafeOrderSettlement.findUnique({
    where: { id: input.settlementId },
    select: {
      id: true,
      orderId: true,
      amount: true,
      cashAmount: true,
      upiAmount: true,
      receivedAt: true,
      note: true,
    },
  });
  if (!settlement) return { success: false, error: "Instalment not found" };

  const order = await db.cafeOrder.findUnique({
    where: { id: settlement.orderId },
    select: {
      id: true,
      createdAt: true,
      totalAmount: true,
      payment: { select: { status: true, amount: true } },
      settlements: { select: { id: true, amount: true } },
    },
  });
  if (!order) return { success: false, error: "Order not found" };

  // This instalment is excluded from the ceiling — it is the one being
  // replaced, not a second one being added.
  const others = round2(
    order.settlements
      .filter((s) => s.id !== settlement.id)
      .reduce((sum, s) => sum + s.amount, 0),
  );
  const { counter } = capturedFrom(order.payment, []);

  const resolved = resolveSettlementEdit({
    totalAmount: order.totalAmount,
    counterCaptured: counter,
    otherSettlements: others,
    cashAmount: input.cashAmount,
    upiAmount: input.upiAmount,
  });
  if (!resolved.ok) return { success: false, error: resolved.error };

  let receivedAt = settlement.receivedAt;
  if (input.receivedAt !== undefined) {
    const parsed = parseReceivedAt(input.receivedAt);
    if (!parsed.ok) return { success: false, error: parsed.error };
    receivedAt = parsed.date;
  }

  // Money cannot arrive before the sale it settles. The order-date
  // editor refuses the mirror of this, so the pair cannot be walked
  // into an impossible state from either side.
  const orderKey = istDateKey(order.createdAt);
  const receivedKey = istDateKey(receivedAt);
  if (receivedKey < orderKey) {
    return {
      success: false,
      error: `This order is dated ${orderKey} — a balance cannot have arrived on ${receivedKey}, before the sale`,
    };
  }

  const prevNote = settlement.note ?? null;
  const nextNote = input.note?.trim() || null;
  const changes = [
    settlement.amount !== resolved.value.amount
      ? `amount ₹${settlement.amount} → ₹${resolved.value.amount}`
      : null,
    settlement.cashAmount !== resolved.value.cashAmount ||
    settlement.upiAmount !== resolved.value.upiAmount
      ? `tender Cash ₹${settlement.cashAmount} / UPI ₹${settlement.upiAmount} → Cash ₹${resolved.value.cashAmount} / UPI ₹${resolved.value.upiAmount}`
      : null,
    istDateKey(settlement.receivedAt) !== receivedKey
      ? `received ${istDateKey(settlement.receivedAt)} → ${receivedKey}`
      : null,
    prevNote !== nextNote
      ? `note ${prevNote ? `"${prevNote}"` : "(blank)"} → ${nextNote ? `"${nextNote}"` : "(blank)"}`
      : null,
  ].filter(Boolean);

  if (changes.length === 0) {
    const { counter: c, later: l } = capturedFrom(order.payment, order.settlements);
    return {
      success: true,
      dueAmount: Math.max(0, round2(order.totalAmount - c - l)),
    };
  }

  await db.$transaction(async (tx) => {
    await tx.cafeOrderSettlement.update({
      where: { id: settlement.id },
      data: {
        amount: resolved.value.amount,
        cashAmount: resolved.value.cashAmount,
        upiAmount: resolved.value.upiAmount,
        method: resolved.value.method,
        receivedAt,
        note: nextNote,
      },
    });
    await tx.cafeOrderEditHistory.create({
      data: {
        orderId: order.id,
        adminId: admin.id,
        adminUsername: admin.username,
        editType: "SETTLEMENT_EDITED",
        previousAmount: settlement.amount,
        newAmount: resolved.value.amount,
        note: `Instalment corrected — ${changes.join(", ")}`,
      },
    });
    await reconcilePaymentStatus(tx, order.id);
  });

  return { success: true, dueAmount: resolved.value.dueAfter };
}

/**
 * Remove an instalment that should never have been recorded.
 *
 * A hard delete, not a flag: this row IS the receipt, and a
 * soft-deleted one still has to be filtered out of every revenue
 * query that sums the table — one missed filter and the money is back
 * in the takings. The history row carries what it said, which is what
 * an audit actually needs.
 */
export async function deleteCafeSettlement(
  settlementId: string,
): Promise<
  { success: true; dueAmount: number } | { success: false; error: string }
> {
  const admin = await requireCafeAdminWithDetails();

  const settlement = await db.cafeOrderSettlement.findUnique({
    where: { id: settlementId },
    select: {
      id: true,
      orderId: true,
      amount: true,
      cashAmount: true,
      upiAmount: true,
      receivedAt: true,
    },
  });
  if (!settlement) return { success: false, error: "Instalment not found" };

  await db.$transaction(async (tx) => {
    await tx.cafeOrderSettlement.delete({ where: { id: settlement.id } });
    await tx.cafeOrderEditHistory.create({
      data: {
        orderId: settlement.orderId,
        adminId: admin.id,
        adminUsername: admin.username,
        editType: "SETTLEMENT_DELETED",
        previousAmount: settlement.amount,
        newAmount: 0,
        note: `Instalment removed — ₹${settlement.amount} (Cash ₹${settlement.cashAmount} / UPI ₹${settlement.upiAmount}) received ${istDateKey(settlement.receivedAt)}`,
      },
    });
    // Deleting money that closed an order reopens it.
    await reconcilePaymentStatus(tx, settlement.orderId);
  });

  const after = await getCafeOrderDue(settlement.orderId);
  return { success: true, dueAmount: after?.dueAmount ?? 0 };
}

/** Orders still owing money, newest first — the "who owes us" list. */
export async function listCafeOrdersWithDue(): Promise<CafeDueSummary[]> {
  await requireAdmin("MANAGE_CAFE_ORDERS");
  const orders = await db.cafeOrder.findMany({
    where: { payment: { status: "PARTIAL" } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      orderNumber: true,
      totalAmount: true,
      payment: { select: { status: true, amount: true } },
      settlements: {
        orderBy: { receivedAt: "asc" },
        select: {
          id: true,
          amount: true,
          cashAmount: true,
          upiAmount: true,
          method: true,
          receivedAt: true,
          note: true,
        },
      },
    },
  });
  return orders.map((o) => {
    const { counter, later } = capturedFrom(o.payment, o.settlements);
    return {
      orderId: o.id,
      orderNumber: o.orderNumber,
      totalAmount: o.totalAmount,
      collectedAtCounter: counter,
      collectedLater: later,
      dueAmount: Math.max(0, round2(o.totalAmount - counter - later)),
      settlements: o.settlements,
    };
  });
}
