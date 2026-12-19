"use server";

import { after } from "next/server";
import { db } from "@/lib/db";
import { resolveCaptureEdit } from "@/lib/cafe-capture";
import { istDateKey } from "@/lib/ist";
import { resolveOrderDate } from "@/lib/cafe-order-date";
import { requireAdmin } from "@/lib/admin-auth";
import { CafeOrderStatus, PaymentMethod } from "@prisma/client";
import { normalizeIndianPhone } from "@/lib/phone";
import { sendTemplatedToUser } from "@/lib/push-templates";
import { releaseCafeCoupon } from "@/lib/cafe-intent";

// Thrown inside the order transaction when a stock decrement loses
// the race, so the whole order rolls back instead of leaving a
// phantom row (with an already-COMPLETED payment) behind after the
// admin was told the item sold out. Carries the operator-facing
// message; the catch in adminCreateCafeOrder surfaces it.
class CafeStockRaceError extends Error {}

async function requireCafeAdmin() {
  const user = await requireAdmin("MANAGE_CAFE_ORDERS");
  return user.id;
}

async function requireCafeAdminWithDetails() {
  const user = await requireAdmin("MANAGE_CAFE_ORDERS");
  const adminUser = await db.adminUser.findUnique({
    where: { id: user.id },
    select: { id: true, username: true },
  });
  if (!adminUser) throw new Error("Admin user not found");
  return adminUser;
}

/**
 * Every action below is gated behind MANAGE_CAFE_ORDERS for every caller.
 * `requireAdmin` resolves the caller from the web cookie session OR the
 * mobile Bearer JWT, so the mobile admin routes call these plainly and the
 * resolved identity still flows through to the audit log +
 * push-notification author. There is no auth-bypass argument — in a
 * "use server" module the arguments come from the client.
 */

/**
 * What is still owed on an order, as a filter.
 *
 *   unpaid   nothing has been captured at all
 *   partial  something has, but not all of it — the one worth having
 *   due      unpaid or partial: anything with money outstanding
 *   paid     nothing left to collect
 *
 * Distinct from CafePayment.status, which records what the payment ROW
 * says rather than what the arithmetic says. The two disagree in
 * exactly the cases that matter: an order part-settled in cash carries
 * instalments the payment row knows nothing about, and a status
 * corrected by hand can claim COMPLETED over a balance. The money is
 * the truth, so this filters on the money.
 */
export type CafeDueFilter = "unpaid" | "partial" | "due" | "paid";

export async function getCafeOrders(
  filters?: {
    date?: string;
    status?: CafeOrderStatus;
    search?: string;
    page?: number;
    due?: CafeDueFilter;
  },
) {
  await requireCafeAdmin();

  const page = filters?.page ?? 1;
  const limit = 20;
  const skip = (page - 1) * limit;

  // Default — hide PENDING_PAYMENT from every admin list. These
  // are mid-checkout intents that haven't been paid for and
  // haven't decremented stock yet; they're not real orders to the
  // operator. An explicit `filters.status === "PENDING_PAYMENT"`
  // can still surface them (for ops debugging), but the default
  // tab views never do.
  const where: Record<string, unknown> = {
    status: { not: "PENDING_PAYMENT" },
  };

  if (filters?.date) {
    const start = new Date(filters.date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(filters.date);
    end.setHours(23, 59, 59, 999);
    where.createdAt = { gte: start, lte: end };
  }

  if (filters?.status) {
    // Explicit status filter overrides the PENDING_PAYMENT
    // exclusion above — useful for an "orphaned payments" view.
    where.status = filters.status;
  }

  if (filters?.search) {
    where.OR = [
      { orderNumber: { contains: filters.search, mode: "insensitive" } },
      { guestName: { contains: filters.search, mode: "insensitive" } },
      { guestPhone: { contains: filters.search, mode: "insensitive" } },
      { user: { name: { contains: filters.search, mode: "insensitive" } } },
      { user: { phone: { contains: filters.search, mode: "insensitive" } } },
    ];
  }

  // The outstanding balance is arithmetic over three tables, not a
  // column, so it cannot go in a Prisma `where`. Filtering it in JS
  // after `take: 20` would filter only the page already fetched and
  // report a total for the unfiltered set — a list that says "47
  // orders" and shows three. So when this filter is on, SQL decides
  // which ids qualify and Prisma then loads exactly those.
  if (filters?.due) {
    const due = filters.due;
    // Rounded to the paisa before comparing. Float sums leave
    // balances like 0.0000000001 that are nobody's debt, and without
    // this an order would sit in "has a balance" forever.
    const rows = await db.$queryRaw<{ id: string }[]>`
      WITH money AS (
        SELECT o.id,
               o."totalAmount" AS total,
               COALESCE((SELECT p.amount FROM "CafePayment" p
                          WHERE p."orderId" = o.id
                            AND p.status IN ('COMPLETED', 'PARTIAL')), 0)
             + COALESCE((SELECT SUM(s.amount) FROM "CafeOrderSettlement" s
                          WHERE s."orderId" = o.id), 0) AS captured
        FROM "CafeOrder" o
        WHERE o.status <> 'PENDING_PAYMENT'
      )
      SELECT id FROM money
      WHERE CASE ${due}
        WHEN 'paid'    THEN ROUND((total - captured)::numeric, 2) <= 0
        WHEN 'due'     THEN ROUND((total - captured)::numeric, 2) > 0
        -- Nothing captured at all, as opposed to some of it.
        WHEN 'unpaid'  THEN ROUND((total - captured)::numeric, 2) > 0
                            AND ROUND(captured::numeric, 2) <= 0
        -- Part paid: money has come in, and money is still owed. The
        -- case this filter exists for.
        WHEN 'partial' THEN ROUND((total - captured)::numeric, 2) > 0
                            AND ROUND(captured::numeric, 2) > 0
        ELSE TRUE
      END
    `;
    where.id = { in: rows.map((r) => r.id) };
  }

  const [orders, total] = await Promise.all([
    db.cafeOrder.findMany({
      where,
      include: {
        items: { include: { cafeItem: { select: { name: true, isVeg: true } } } },
        user: { select: { id: true, name: true, email: true, phone: true } },
        payment: true,
        // Needed to work out what is still owed on a part-paid order.
        settlements: { select: { amount: true } },
        createdByAdmin: { select: { username: true } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    db.cafeOrder.count({ where }),
  ]);

  // Attach the outstanding balance so the list can flag part-paid orders
  // without every caller re-deriving it. Always computed, never stored —
  // a stored balance goes stale the moment an order is edited.
  const rows = orders.map((o) => {
    const captured =
      (o.payment && (o.payment.status === "COMPLETED" || o.payment.status === "PARTIAL")
        ? o.payment.amount
        : 0) + o.settlements.reduce((sum, x) => sum + x.amount, 0);
    return {
      ...o,
      dueAmount: Math.max(0, Math.round((o.totalAmount - captured) * 100) / 100),
    };
  });

  return { orders: rows, total, page, totalPages: Math.ceil(total / limit) };
}

export async function getCafeOrderStats() {
  await requireCafeAdmin();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  // Exclude both CANCELLED (the original rule) and PENDING_PAYMENT
  // (new — these are mid-checkout intents, not real orders). Stats
  // should reflect only orders that actually transacted.
  const excludedStatuses: CafeOrderStatus[] = ["CANCELLED", "PENDING_PAYMENT"];

  const [todayOrders, todayRevenue, pendingCount, popularItems] =
    await Promise.all([
      db.cafeOrder.count({
        where: {
          createdAt: { gte: today, lt: tomorrow },
          status: { notIn: excludedStatuses },
        },
      }),
      db.cafeOrder.aggregate({
        where: {
          createdAt: { gte: today, lt: tomorrow },
          status: { notIn: excludedStatuses },
        },
        _sum: { totalAmount: true },
      }),
      db.cafeOrder.count({
        where: { status: "PENDING" },
      }),
      db.cafeOrderItem.groupBy({
        by: ["itemName"],
        where: {
          order: {
            createdAt: { gte: today, lt: tomorrow },
            status: { notIn: excludedStatuses },
          },
        },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: "desc" } },
        take: 5,
      }),
    ]);

  return {
    todayOrders,
    todayRevenue: todayRevenue._sum.totalAmount ?? 0,
    pendingCount,
    popularItems: popularItems.map((p) => ({
      name: p.itemName,
      quantity: p._sum.quantity ?? 0,
    })),
  };
}

export async function getLiveCafeOrders() {
  await requireCafeAdmin();

  // Bound the result so a runaway queue can't OOM the serverless worker.
  // A kitchen realistically never has more than ~50 open orders; 200 is a
  // safety margin before the page should switch to paginating.
  const orders = await db.cafeOrder.findMany({
    where: {
      status: { in: ["PENDING", "PREPARING", "READY"] },
    },
    include: {
      items: { include: { cafeItem: { select: { name: true, isVeg: true } } } },
      user: { select: { id: true, name: true, email: true, phone: true } },
      payment: true,
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });

  const grouped = {
    PENDING: orders.filter((o) => o.status === "PENDING"),
    PREPARING: orders.filter((o) => o.status === "PREPARING"),
    READY: orders.filter((o) => o.status === "READY"),
  };

  return grouped;
}

const STATUS_PIPELINE: Record<CafeOrderStatus, CafeOrderStatus[]> = {
  // PENDING_PAYMENT is a checkout intent that only flips via the
  // payment-verify route (→ PENDING/COMPLETED) or the cafe-cancel
  // path (→ CANCELLED). No admin manual transitions allowed — the
  // gateway owns this state. The empty array enforces that
  // `updateCafeOrderStatus` rejects any attempt to move out of it.
  PENDING_PAYMENT: [],
  PENDING: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  READY: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export async function updateCafeOrderStatus(
  orderId: string,
  newStatus: CafeOrderStatus,
) {
  const admin = await requireCafeAdminWithDetails();

  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      select: { id: true, status: true, orderNumber: true, userId: true },
    });

    if (!order) return { success: false, error: "Order not found" };

    const allowedTransitions = STATUS_PIPELINE[order.status];
    if (!allowedTransitions.includes(newStatus)) {
      return {
        success: false,
        error: `Cannot transition from ${order.status} to ${newStatus}`,
      };
    }

    await db.$transaction([
      db.cafeOrder.update({
        where: { id: orderId },
        data: { status: newStatus },
      }),
      db.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "STATUS_CHANGED",
          note: `Status changed from ${order.status} to ${newStatus}`,
        },
      }),
    ]);

    // Customer-facing push for the meaningful status flips. PREPARING
    // ("we're cooking your order") and READY ("come pick it up") are
    // the two the customer cares about; COMPLETED and CANCELLED happen
    // after the customer is already at the venue (or the order died for
    // a reason they already know about), so no push for those.
    // after(): a bare fire-and-forget is killed when the function freezes.
    if (order.userId && (newStatus === "PREPARING" || newStatus === "READY")) {
      const isReady = newStatus === "READY";
      const userId = order.userId;
      const orderNumber = String(order.orderNumber);
      after(async () => {
        await sendTemplatedToUser(
          userId,
          isReady ? "cafe_order_ready" : "cafe_order_preparing",
          { orderNumber },
          { kind: "cafe_order_status", cafeOrderId: orderId, status: newStatus },
        ).catch((err) => console.error("Cafe order push failed:", err));
      });
    }

    // Award reward points when the order is COMPLETED (food delivered).
    // Idempotent at the lib layer — safe even if the order toggles
    // backwards through COMPLETED. Also inside after() — nothing
    // re-invokes this, so losing it to the freeze loses the points.
    if (newStatus === "COMPLETED" && order.userId) {
      after(async () => {
        const { awardCafePoints } = await import("@/lib/rewards/earn");
        await awardCafePoints(orderId).catch((err) =>
          console.error("[rewards] cafe award failed for", orderId, err),
        );
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to update order status:", error);
    return { success: false, error: "Failed to update status" };
  }
}

/**
 * Look up an existing customer by phone number. Returns the matching
 * User row (id, name, email, phone) or null. Used by the admin
 * create-order form to pre-fill the customer name once the admin
 * has typed a 10-digit phone — see /admin/cafe-orders/create.
 *
 * Matches against the canonical "+91XXXXXXXXXX" form stored in
 * User.phone (normalizeIndianPhone handles the strip+prefix).
 */
export async function findCafeCustomerByPhone(rawPhone: string) {
  await requireCafeAdmin();
  const trimmed = rawPhone.trim();
  if (trimmed.length < 10) return { customer: null };
  const normalized = normalizeIndianPhone(trimmed);
  const customer = await db.user.findFirst({
    where: { phone: normalized },
    select: { id: true, name: true, email: true, phone: true },
  });
  return { customer };
}

export async function adminCreateCafeOrder(data: {
  items: { cafeItemId: string; quantity: number }[];
  userId?: string;
  guestName?: string;
  guestPhone?: string;
  // Phone-first customer flow. When `customerPhone` is provided,
  // the action looks up an existing User by phone; on miss it
  // creates a new User with this phone + customerName (and uses
  // that id for `userId`). Takes precedence over the legacy
  // userId / guestName / guestPhone trio.
  customerPhone?: string;
  customerName?: string;
  // Optional flat discount in rupees. Reduces the order total +
  // payment amount + edit-history newAmount by this much. Bound
  // at the action layer to never push the total below zero.
  discountAmount?: number;
  paymentMethod: PaymentMethod;
  // Optional split-payment spec. When provided, paymentMethod is
  // ignored / overridden by the dominant slice (CASH if cashAmount
  // ≥ upiAmount, else UPI_QR), the payment is marked COMPLETED
  // straight away (admin recorded the already-collected mixed
  // tender), and splitCashAmount / splitUpiAmount get stamped on
  // the CafePayment row — same denormalised shape that
  // markCafePaymentCollected uses on the order-detail page.
  //
  // Constraint: cashAmount + upiAmount must equal the order total
  // (post-discount), and at least one of them must be > 0.
  split?: { cashAmount: number; upiAmount: number };
  // "Take the food now, pay later" — nothing is collected at the
  // counter and the WHOLE total becomes a balance. Wins over
  // `split` when both are sent, because it is the more specific
  // statement about what changed hands (nothing).
  //
  // Lands as PARTIAL with amount 0 rather than PENDING: PENDING is
  // the abandoned-checkout state (a customer order whose gateway
  // never came back) and is deliberately excluded from the
  // who-owes-us list, so a genuine counter due filed under it would
  // never be chased. PARTIAL/0 is literally true — some of it is
  // paid, and that some is nothing — and puts the order in front of
  // the admin everywhere a part-paid one already appears.
  collectLater?: boolean;
  // The calendar day the sale happened, "YYYY-MM-DD", read as IST.
  // Omitted (or today) = business as usual. Any other day records a
  // sale that happened then: the order's createdAt and the payment's
  // confirmedAt both carry it, which is what moves it in the analytics
  // (bucketed on createdAt) and on the invoice (confirmedAt). Past and
  // future are both allowed.
  //
  // Two consequences are deliberate. A dated-elsewhere order is always
  // COMPLETED, never a kitchen ticket — see the status routing below.
  // And stock still moves NOW, because the shelf is being corrected at
  // the moment the admin types it, whatever day the sale is filed on.
  orderDate?: string;
  note?: string;
}) {
  // Resolves the acting admin from the web session or the mobile bearer
  // token — the mobile admin route reuses this action directly.
  const admin = await requireCafeAdminWithDetails();

  try {
    if (!data.items || data.items.length === 0) {
      return { success: false, error: "At least one item is required" };
    }

    const todayKey = istDateKey(new Date());
    const dateRes = resolveOrderDate(data.orderDate, todayKey);
    if (!dateRes.ok) return { success: false, error: dateRes.error };
    const { at: orderedAt, isToday: isTodayOrder, dateKey: orderDateKey } = dateRes;

    // Validate items exist and are available
    const cafeItemIds = data.items.map((i) => i.cafeItemId);
    const cafeItems = await db.cafeItem.findMany({
      where: { id: { in: cafeItemIds }, isAvailable: true },
    });

    if (cafeItems.length !== cafeItemIds.length) {
      return {
        success: false,
        error: "Some items are unavailable or not found",
      };
    }

    const itemMap = new Map(cafeItems.map((i) => [i.id, i]));

    // Stock guard — mirror of the customer path in
    // actions/cafe-orders.ts. NULL quantity = unlimited /
    // kitchen-prepared; non-null = trackable stock that must
    // cover the requested line.
    for (const line of data.items) {
      const cafeItem = itemMap.get(line.cafeItemId)!;
      if (cafeItem.quantity !== null && cafeItem.quantity < line.quantity) {
        return {
          success: false,
          error: cafeItem.quantity === 0
            ? `${cafeItem.name} is out of stock`
            : `Only ${cafeItem.quantity} ${cafeItem.name} left — please reduce the quantity`,
        };
      }
    }

    // Calculate totals
    let originalAmount = 0;
    const orderItems = data.items.map((item) => {
      const cafeItem = itemMap.get(item.cafeItemId)!;
      const totalPrice = cafeItem.price * item.quantity;
      originalAmount += totalPrice;
      return {
        cafeItemId: item.cafeItemId,
        itemName: cafeItem.name,
        quantity: item.quantity,
        unitPrice: cafeItem.price,
        totalPrice,
      };
    });

    // Apply admin-entered flat discount. Bound at the action layer
    // so a typo in the form (₹1000 discount on a ₹100 order) lands
    // as 100% off rather than a negative total.
    const rawDiscount = Math.max(0, data.discountAmount ?? 0);
    const discountAmount = Math.min(rawDiscount, originalAmount);
    const totalAmount = originalAmount - discountAmount;

    // Generate order number with random suffix to prevent race condition
    const orderCount = await db.cafeOrder.count();
    const rand = Math.random().toString(36).substring(2, 5).toUpperCase();
    const orderNumber = `MA-CAFE-${String(orderCount + 1).padStart(4, "0")}-${rand}`;

    // Resolve the split spec (if any) into the actual payment
    // shape — method (dominant slice), status, and the
    // denormalised splitCashAmount / splitUpiAmount columns.
    //
    // Status: admin-created orders are always COMPLETED on the
    // payment side. The admin types the order at the counter
    // while the customer hands them the money — there's no
    // separate "wait for the customer to pay" step, so the
    // previous CASH / UPI_QR → PENDING gating was a redundant
    // extra click that always immediately got resolved by
    // "Mark collected at counter". Skip it: every method
    // resolves to COMPLETED here, with confirmedAt / confirmedBy
    // stamped to the creating admin — unless the admin says
    // otherwise, by under-paying a split (PARTIAL) or choosing
    // pay-later (PARTIAL, nothing collected).
    //
    // Validation (split path): both slices ≥ 0, at least one > 0,
    // sum equals the post-discount total within a 1-paise
    // rounding window.
    let resolvedMethod: PaymentMethod = data.paymentMethod;
    let resolvedPaymentStatus:
      | "PENDING"
      | "COMPLETED"
      | "PARTIAL"
      | "FAILED"
      | "REFUNDED" = "COMPLETED";
    let splitCashAmount: number | null = null;
    let splitUpiAmount: number | null = null;

    // Nothing collected: the entire total is owed. A free order
    // (100% discount, or a ₹0 cart) has nothing to owe, so it falls
    // through to the normal COMPLETED path — "pay later" on a bill
    // of ₹0 would otherwise create a due that can never be settled.
    const collectLater = !!data.collectLater && totalAmount > 0.01;

    if (collectLater) {
      resolvedPaymentStatus = "PARTIAL";
      // Slices stay null. Zeroes here would read as a genuine mixed
      // tender to the order page's "is mixed?" check (any non-null
      // slice) and print a "₹0 cash + ₹0 UPI" breakdown for a
      // payment that never happened.
      splitCashAmount = null;
      splitUpiAmount = null;
      // Keep the caller's method rather than deriving one: with no
      // money in hand there is no dominant slice, and the method is
      // only a guess at how the balance will arrive. Whatever is
      // actually collected later carries its own method on the
      // settlement row.
    } else if (data.split) {
      const cash = Math.max(0, data.split.cashAmount ?? 0);
      const upi = Math.max(0, data.split.upiAmount ?? 0);
      if (cash + upi <= 0) {
        return {
          success: false,
          error:
            "Enter a cash or UPI amount — or choose Pay Later to record the whole bill as due",
        };
      }
      // Overpayment is still a mistake; UNDERpayment is now legitimate —
      // the customer settles the rest later. The shortfall is not stored:
      // due = order total − everything captured, derived wherever it's
      // needed, so it can never drift out of step with the money rows.
      if (cash + upi - totalAmount > 0.01) {
        return {
          success: false,
          error: `Split is more than the order total ₹${totalAmount} (got ₹${cash + upi})`,
        };
      }
      resolvedMethod = upi > cash ? "UPI_QR" : "CASH";
      // PARTIAL is what makes the pending amount visible everywhere. The
      // captured slice still counts as revenue on the day it was taken —
      // see the PARTIAL handling in admin-analytics and the CA report.
      resolvedPaymentStatus =
        totalAmount - (cash + upi) > 0.01 ? "PARTIAL" : "COMPLETED";
      splitCashAmount = cash;
      splitUpiAmount = upi;
    }

    // Order-status routing: ready-to-serve items (CafeItem.quantity
    // is a non-null integer — drinks, ice-cream, packaged snacks)
    // are handed over at the counter the moment the order is rung
    // up, so they skip the kitchen pipeline entirely and land
    // straight in COMPLETED. Kitchen-prepared items (quantity is
    // NULL — sandwiches, hot meals) need PREPARING → READY →
    // COMPLETED, so the order starts at PENDING and the kitchen
    // kanban takes over. Mixed orders (some of each) stay PENDING
    // — the kitchen sees the whole ticket so the ready items get
    // handed over alongside the prepared ones, not separately.
    const allReady = data.items.every(
      (line) => itemMap.get(line.cafeItemId)?.quantity != null,
    );
    // An order dated to any day but today is a bookkeeping entry, not a
    // ticket, so it completes on arrival whatever it contains.
    //
    // This is load-bearing, not tidiness. getLiveCafeOrders() selects
    // every PENDING/PREPARING/READY order with no date filter at all and
    // sorts createdAt ASC, so a backdated order holding one kitchen item
    // would pin itself to the TOP of the live kitchen board and stay
    // there until someone noticed and cancelled it. A future-dated one
    // would show up on the board today, days before the food is wanted.
    const orderStatus: "PENDING" | "COMPLETED" =
      allReady || !isTodayOrder ? "COMPLETED" : "PENDING";

    // Phone-first customer resolution. When customerPhone is sent,
    // we look up a user by normalised phone first; on miss we
    // create a fresh User with the phone (+ optional name). The
    // resolved userId then drives both Order.userId AND the
    // guestName/guestPhone columns are nulled out (no stale guest
    // data on a real account-attached order).
    //
    // Falls back to the legacy userId / guest fields when the new
    // customerPhone arg is absent, so existing callers (mobile
    // admin, server-side imports) keep working unchanged.
    let resolvedUserId: string | null = data.userId ?? null;
    let resolvedGuestName: string | null = data.guestName?.trim() || null;
    let resolvedGuestPhone: string | null = data.guestPhone?.trim()
      ? normalizeIndianPhone(data.guestPhone.trim())
      : null;

    const customerPhoneRaw = data.customerPhone?.trim();
    if (customerPhoneRaw && customerPhoneRaw.length >= 10) {
      const normalised = normalizeIndianPhone(customerPhoneRaw);
      const existing = await db.user.findFirst({
        where: { phone: normalised },
        select: { id: true },
      });
      if (existing) {
        resolvedUserId = existing.id;
        resolvedGuestName = null;
        resolvedGuestPhone = null;
      } else {
        // No matching user — create one carrying the phone (+
        // name when provided). Bare-phone records are a valid
        // first-time customer record that the venue can flesh out
        // later. The User schema requires no fields beyond the
        // ones set here.
        const created = await db.user.create({
          data: {
            phone: normalised,
            name: data.customerName?.trim() || null,
          },
          select: { id: true },
        });
        resolvedUserId = created.id;
        resolvedGuestName = null;
        resolvedGuestPhone = null;
      }
    }

    // Iterated in a fixed id order rather than the caller's item
    // order: the decrement's row locks are held until the transaction
    // commits, so two orders touching the same items in opposite
    // order would deadlock (Postgres 40P01).
    const stockLines = [...data.items].sort((a, b) =>
      a.cafeItemId.localeCompare(b.cafeItemId),
    );

    // The order row (with its payment already stamped COMPLETED) and
    // the stock decrements land together or not at all. Previously
    // the create committed on its own, so an order that lost the
    // decrement race left a phantom CafeOrder carrying a COMPLETED
    // payment behind after the admin was told the item sold out.
    const order = await db.$transaction(async (tx) => {
      const created = await tx.cafeOrder.create({
        data: {
          orderNumber,
          userId: resolvedUserId,
          guestName: resolvedGuestName,
          guestPhone: resolvedGuestPhone,
          status: orderStatus,
          totalAmount,
          originalAmount,
          discountAmount,
          note: data.note?.trim() || null,
          // Overriding the @default(now()). This is the column cafe
          // analytics buckets on, so it is what actually files the sale
          // under the chosen day.
          createdAt: orderedAt,
          createdByAdminId: admin.id,
          items: {
            create: orderItems,
          },
          payment: {
            create: {
              method: resolvedMethod,
              status: resolvedPaymentStatus,
              // PARTIAL stores what was actually COLLECTED, not the order
              // total — this column is what revenue sums, so leaving the
              // full total here would book money the venue hasn't got.
              // Every other status keeps the total: PENDING means "this
              // much is expected" and is excluded from revenue anyway.
              amount:
                resolvedPaymentStatus === "PARTIAL"
                  ? (splitCashAmount ?? 0) + (splitUpiAmount ?? 0)
                  : totalAmount,
              // Stamp split slices when a split spec was provided.
              // Stays null on single-method orders so the order
              // detail page's "is mixed?" check (any non-null slice)
              // keeps its meaning.
              splitCashAmount,
              splitUpiAmount,
              // PARTIAL is confirmed money too — the cash is in the till
              // today even though the order isn't square. Revenue is
              // cash-basis on this date, so it must be stamped. The one
              // PARTIAL that isn't: a pay-later order, where nothing was
              // handed over. Stamping it would date a receipt for ₹0.
              // orderedAt, not now(): this is the receipt date the
              // invoice prints (app/api/cafe-invoice reads confirmedAt
              // first), so a sale filed under the 10th must not hand the
              // customer a bill dated the 18th.
              confirmedAt:
                !collectLater &&
                (resolvedPaymentStatus === "COMPLETED" ||
                  resolvedPaymentStatus === "PARTIAL")
                  ? orderedAt
                  : null,
              confirmedBy: resolvedPaymentStatus === "COMPLETED" ? admin.id : null,
            },
          },
          editHistory: {
            create: {
              adminId: admin.id,
              adminUsername: admin.username,
              editType: "ORDER_CREATED",
              newAmount: totalAmount,
              note: [
                `Order created by ${admin.username}`,
                !isTodayOrder
                  ? `recorded for ${orderDateKey}, entered ${todayKey}`
                  : null,
                allReady
                  ? "all items ready-to-serve, handed over at counter (status: COMPLETED)"
                  : null,
                discountAmount > 0
                  ? `discount ₹${discountAmount} applied`
                  : null,
                collectLater
                  ? `nothing collected at the counter — ₹${totalAmount} due`
                  : data.split
                    ? `split payment Cash ₹${data.split.cashAmount} + UPI ₹${data.split.upiAmount}`
                    : null,
              ]
                .filter(Boolean)
                .join(" — "),
            },
          },
        },
        include: {
          items: true,
          payment: true,
        },
      });

      // Atomic stock decrement for trackable items. Same race-safe
      // pattern as the customer order path — `updateMany` with a
      // gte guard so two simultaneous orders can't drive stock
      // negative. NULL-quantity items (kitchen-prepared) skip the
      // update entirely.
      for (const line of stockLines) {
        const cafeItem = itemMap.get(line.cafeItemId)!;
        if (cafeItem.quantity === null) continue;
        const updated = await tx.cafeItem.updateMany({
          where: {
            id: line.cafeItemId,
            quantity: { gte: line.quantity },
          },
          data: { quantity: { decrement: line.quantity } },
        });
        if (updated.count === 0) {
          throw new CafeStockRaceError(
            `${cafeItem.name} sold out before we could record the order — please try again with reduced quantity`,
          );
        }
      }

      return created;
    });

    // Parity with the other direct-COMPLETED cafe paths
    // (actions/cafe-orders.ts, app/api/mobile/cafe/orders/route.ts,
    // lib/cafe-intent.ts): an all-ready order lands STRAIGHT in
    // COMPLETED and never *transitions* into it, so the
    // status-transition award hook in updateCafeOrderStatus never
    // fires — a counter sale of ready-to-serve items would earn 0
    // without this. Only when bound to a real resolved customer;
    // guest/walk-in orders (resolvedUserId null) never earn.
    // Idempotent at the lib layer, and inside after() — a bare
    // fire-and-forget promise is killed by the serverless freeze.
    if (orderStatus === "COMPLETED" && resolvedUserId) {
      after(async () => {
        const { awardCafePoints } = await import("@/lib/rewards/earn");
        await awardCafePoints(order.id).catch((err) =>
          console.error("[rewards] cafe award failed for", order.id, err),
        );
      });
    }

    return { success: true, order };
  } catch (error) {
    if (error instanceof CafeStockRaceError) {
      return { success: false, error: error.message };
    }
    console.error("Failed to create cafe order:", error);
    return { success: false, error: "Failed to create order" };
  }
}

/**
 * Edit the note on an existing cafe order.
 *
 * The note is the only free-text field on an order and it is the one
 * thing an admin reliably gets wrong in the rush at the counter — a
 * table number typed into the wrong order, a "no onion" that arrived
 * after the ticket was rung up. Everything else on the order already
 * had a correction path (items, quantities, payment, status); this was
 * the gap.
 *
 * Deliberately unrestricted by order status. A COMPLETED or CANCELLED
 * order is exactly the one whose note someone later needs to annotate,
 * and the note carries no money — nothing downstream computes from it,
 * so there is no total to keep in step and no reason to lock it.
 *
 * Every edit lands in the order's edit history with the old text, so
 * the note is correctable without being quietly rewritable.
 */
export async function updateCafeOrderNote(
  orderId: string,
  rawNote: string,
): Promise<{ success: true; note: string | null } | { success: false; error: string }> {
  const admin = await requireCafeAdminWithDetails();

  // Empty clears the note. Trimmed so a box of spaces does not read as
  // a note that exists but shows nothing.
  const next = rawNote.trim() || null;
  if (next && next.length > 500) {
    return { success: false, error: "Note is too long (500 characters max)" };
  }

  const order = await db.cafeOrder.findUnique({
    where: { id: orderId },
    select: { id: true, note: true },
  });
  if (!order) return { success: false, error: "Order not found" };

  // Nothing changed — say so rather than writing a history row that
  // records an edit that did not happen.
  if ((order.note ?? null) === next) return { success: true, note: next };

  await db.$transaction(async (tx) => {
    await tx.cafeOrder.update({
      where: { id: orderId },
      data: { note: next },
    });
    await tx.cafeOrderEditHistory.create({
      data: {
        orderId,
        adminId: admin.id,
        adminUsername: admin.username,
        editType: "NOTE_EDITED",
        // The old text is the point of the entry: without it the
        // history says a note changed but not what it used to say.
        note: order.note
          ? `Note changed from "${order.note}" to ${next ? `"${next}"` : "(cleared)"}`
          : `Note added: "${next}"`,
      },
    });
  });

  return { success: true, note: next };
}

/**
 * Move an order to a different calendar day.
 *
 * Cafe revenue is cash-basis, so the day an order carries is the day
 * its money is reported on — a sale typed in on Monday for Saturday
 * belongs to Saturday. Creation already takes a date (the POS date
 * picker); this is the correction for one entered wrong.
 *
 * TWO columns move together, because two different readers disagree
 * about which one is the sale date:
 *   - `CafeOrder.createdAt`    — what the takings and the analytics
 *                                bucket on.
 *   - `CafePayment.confirmedAt`— what the invoice prints
 *                                (`app/api/cafe-invoice` reads it
 *                                first) and what the cash-vs-online
 *                                collections tally buckets on.
 * Moving only one files the sale on two different days depending on
 * which screen you open. They are stamped together at creation for
 * the same reason.
 *
 * Settlement rows are deliberately NOT moved. An instalment carries
 * the day it actually arrived; that is the whole point of the ledger,
 * and re-dating the sale does not change when the balance was handed
 * over. The one thing that cannot stand is a balance arriving BEFORE
 * the sale, so that is refused rather than silently stored.
 */
export async function updateCafeOrderDate(
  orderId: string,
  dateKey: string,
): Promise<
  { success: true; dateKey: string } | { success: false; error: string }
> {
  const admin = await requireCafeAdminWithDetails();

  const todayKey = istDateKey(new Date());
  const resolved = resolveOrderDate(dateKey, todayKey);
  if (!resolved.ok) return { success: false, error: resolved.error };

  const order = await db.cafeOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      createdAt: true,
      status: true,
      payment: { select: { id: true, confirmedAt: true } },
      settlements: {
        select: { receivedAt: true },
        orderBy: { receivedAt: "asc" },
        take: 1,
      },
    },
  });
  if (!order) return { success: false, error: "Order not found" };

  const prevKey = istDateKey(order.createdAt);
  if (prevKey === resolved.dateKey) {
    // No change — don't write a history row for an edit that didn't
    // happen. Note this compares IST DAYS, not instants: re-saving
    // today's date must not count as a move just because the clock
    // advanced a few minutes.
    return { success: true, dateKey: resolved.dateKey };
  }

  const earliestSettlement = order.settlements[0]?.receivedAt;
  if (earliestSettlement) {
    const settledKey = istDateKey(earliestSettlement);
    if (resolved.dateKey > settledKey) {
      return {
        success: false,
        error: `A balance on this order was collected on ${settledKey} — the sale cannot be dated after the money that settled it`,
      };
    }
  }

  await db.$transaction(async (tx) => {
    await tx.cafeOrder.update({
      where: { id: orderId },
      data: { createdAt: resolved.at },
    });
    // Only a payment that actually has a date gets one. A PENDING row
    // has no confirmedAt because nothing was taken; stamping one here
    // would invent a receipt for money the venue never held.
    if (order.payment?.confirmedAt) {
      await tx.cafePayment.update({
        where: { id: order.payment.id },
        data: { confirmedAt: resolved.at },
      });
    }
    await tx.cafeOrderEditHistory.create({
      data: {
        orderId,
        adminId: admin.id,
        adminUsername: admin.username,
        editType: "ORDER_DATE_CHANGED",
        note: `Order date changed from ${prevKey} to ${resolved.dateKey}${
          order.payment?.confirmedAt ? " (payment date moved with it)" : ""
        }`,
      },
    });
  });

  // No revalidatePath here: every other action in this module leaves
  // refreshing to the caller (router.refresh on web, a query
  // invalidation in the app), and one action quietly doing it
  // differently is how a cache bug gets hard to find.
  return { success: true, dateKey: resolved.dateKey };
}

export async function cancelCafeOrder(
  orderId: string,
  reason: string,
) {
  const admin = await requireCafeAdminWithDetails();

  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { payment: true, items: true },
    });

    if (!order) return { success: false, error: "Order not found" };
    if (order.status === "CANCELLED") {
      return { success: false, error: "Order is already cancelled" };
    }
    if (order.status === "COMPLETED") {
      return { success: false, error: "Cannot cancel a completed order" };
    }

    // Stock restoration. Orders past PENDING_PAYMENT had their
    // Ready-line stock decremented at order-create time (in-person)
    // or at payment-verify time (online). When the admin cancels,
    // return that stock to the shelf so the items become available
    // again to other customers.
    //
    // PENDING_PAYMENT orders never decremented inventory — they
    // were waiting for the gateway to confirm — so they get no
    // stock restoration and no refund (no payment was captured).
    const shouldRestoreStock = order.status !== "PENDING_PAYMENT";
    let stockToRestore: { id: string; quantity: number }[] = [];
    if (shouldRestoreStock) {
      const cafeItemIds = order.items.map((i) => i.cafeItemId);
      const currentItems = await db.cafeItem.findMany({
        where: { id: { in: cafeItemIds } },
        select: { id: true, quantity: true },
      });
      const currentMap = new Map(currentItems.map((c) => [c.id, c]));
      // Only restore lines whose item still tracks stock. If the
      // admin flipped an item from Ready → Prepare since the order
      // was placed, quantity is now null (untracked) and there's
      // nothing meaningful to increment.
      //
      // Sorted by id for the same reason the create path sorts its
      // decrements: these row locks are held to commit, so a cancel and a
      // concurrent order touching the same items in opposite order would
      // deadlock (Postgres 40P01).
      stockToRestore = order.items
        .filter((line) => currentMap.get(line.cafeItemId)?.quantity !== null)
        .map((line) => ({
          id: line.cafeItemId,
          quantity: line.quantity,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
    }

    await db.$transaction(async (tx) => {
      await tx.cafeOrder.update({
        where: { id: orderId },
        data: { status: "CANCELLED" },
      });
      await tx.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "ORDER_CANCELLED",
          previousAmount: order.totalAmount,
          note: reason || "Order cancelled",
        },
      });
      if (order.payment) {
        await tx.cafePayment.update({
          where: { id: order.payment.id },
          data: {
            // PENDING_PAYMENT cancellation never captured the
            // funds; mark FAILED instead of REFUNDED so the
            // refund-due reports don't surface a phantom liability.
            status:
              order.status === "PENDING_PAYMENT" ? "FAILED" : "REFUNDED",
            refundedBy:
              order.status === "PENDING_PAYMENT" ? null : admin.id,
            refundedAt:
              order.status === "PENDING_PAYMENT" ? null : new Date(),
            refundReason: reason,
          },
        });
      }
      // Atomic restore inside the same transaction so a cancel
      // either fully reverts (status + stock + payment together)
      // or none of it lands.
      for (const item of stockToRestore) {
        await tx.cafeItem.update({
          where: { id: item.id },
          data: { quantity: { increment: item.quantity } },
        });
      }

      // Release the coupon claim too. Shared with the UTR reject /
      // expiry cancel paths in actions/upi-payment.ts, which flip an
      // order to CANCELLED without going through this action.
      await releaseCafeCoupon(tx, order);
    });
    return { success: true };
  } catch (error) {
    console.error("Failed to cancel order:", error);
    return { success: false, error: "Failed to cancel order" };
  }
}

export async function searchCafeCustomers(query: string) {
  await requireCafeAdmin();

  if (!query || query.length < 2) return { customers: [] };

  const customers = await db.user.findMany({
    where: {
      OR: [
        { name: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } },
        { phone: { contains: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true, email: true, phone: true },
    take: 10,
  });

  return { customers };
}

/**
 * Recompute an order's stored totals after its line items change by
 * `lineDelta` rupees (negative when lines are removed/shrunk).
 *
 * The edit paths must move originalAmount — the undiscounted sum of
 * the lines — and NOT totalAmount, because line totalPrice is a
 * pre-discount figure. Subtracting it straight off the already
 * discounted totalAmount applies the discount a second time and can
 * drive totalAmount (and CafePayment.amount) negative, which then
 * makes the order unsettleable in markCafePaymentCollected.
 *
 * originalAmount is nullable on older/undiscounted rows; the
 * `totalAmount + discountAmount` fallback matches how the customer
 * confirmation page reconstructs it.
 */
function recomputeCafeOrderTotals(
  order: {
    totalAmount: number;
    originalAmount: number | null;
    discountAmount: number;
  },
  lineDelta: number,
) {
  const originalAmount = Math.max(
    0,
    (order.originalAmount ?? order.totalAmount + order.discountAmount) +
      lineDelta,
  );
  // The recorded discount is carried through untouched and the TOTAL is
  // floored instead. Clamping the discount down to a shrunken subtotal is
  // lossy and one-way — removing a line and adding it straight back would
  // return with a permanently smaller discount, overcharging the customer.
  return {
    originalAmount,
    discountAmount: order.discountAmount,
    totalAmount: Math.max(0, originalAmount - order.discountAmount),
  };
}

export async function addItemsToCafeOrder(
  orderId: string,
  items: { cafeItemId: string; quantity: number }[]
) {
  const admin = await requireCafeAdminWithDetails();

  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) return { success: false, error: "Order not found" };
    if (order.status !== "PENDING" && order.status !== "PREPARING") {
      return { success: false, error: "Can only add items to PENDING or PREPARING orders" };
    }

    const cafeItemIds = items.map((i) => i.cafeItemId);
    const cafeItems = await db.cafeItem.findMany({
      where: { id: { in: cafeItemIds }, isAvailable: true },
    });

    if (cafeItems.length !== cafeItemIds.length) {
      return { success: false, error: "Some items are unavailable" };
    }

    const itemMap = new Map(cafeItems.map((i) => [i.id, i]));
    let addedAmount = 0;
    const newItems = items.map((item) => {
      const cafeItem = itemMap.get(item.cafeItemId)!;
      const totalPrice = cafeItem.price * item.quantity;
      addedAmount += totalPrice;
      return {
        orderId,
        cafeItemId: item.cafeItemId,
        itemName: cafeItem.name,
        quantity: item.quantity,
        unitPrice: cafeItem.price,
        totalPrice,
      };
    });

    const totals = recomputeCafeOrderTotals(order, addedAmount);
    const newTotal = totals.totalAmount;

    // Pre-flight stock check + reservation. Add-on items must be
    // stocked the same way createCafeOrder reserves them — gte
    // guard so a concurrent order can't push us negative. Items
    // with quantity===null (kitchen-prepared) skip the check.
    // We attempt every decrement BEFORE writing anything else, and
    // roll back on race-loss so the add-items operation is
    // atomic.
    const decremented: { id: string; quantity: number }[] = [];
    for (const line of items) {
      const ci = itemMap.get(line.cafeItemId)!;
      if (ci.quantity === null) continue;
      const updated = await db.cafeItem.updateMany({
        where: { id: line.cafeItemId, quantity: { gte: line.quantity } },
        data: { quantity: { decrement: line.quantity } },
      });
      if (updated.count === 0) {
        for (const rb of decremented) {
          await db.cafeItem.update({
            where: { id: rb.id },
            data: { quantity: { increment: rb.quantity } },
          });
        }
        return {
          success: false,
          error:
            ci.quantity === 0
              ? `${ci.name} is out of stock`
              : `Only ${ci.quantity} ${ci.name} left — try a smaller quantity`,
        };
      }
      decremented.push({ id: line.cafeItemId, quantity: line.quantity });
    }

    await db.$transaction([
      db.cafeOrderItem.createMany({ data: newItems }),
      db.cafeOrder.update({
        where: { id: orderId },
        data: totals,
      }),
      db.cafePayment.updateMany({
        where: { orderId },
        data: { amount: newTotal },
      }),
      db.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "ITEMS_ADDED",
          previousAmount: order.totalAmount,
          newAmount: newTotal,
          newItems: items.map((i) => ({
            name: itemMap.get(i.cafeItemId)!.name,
            quantity: i.quantity,
          })),
          note: `Added ${items.length} item(s)`,
        },
      }),
    ]);

    return { success: true };
  } catch (error) {
    console.error("Failed to add items:", error);
    return { success: false, error: "Failed to add items" };
  }
}

export async function cancelItemsFromCafeOrder(
  orderId: string,
  orderItemIds: string[]
) {
  const admin = await requireCafeAdminWithDetails();

  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) return { success: false, error: "Order not found" };
    if (order.status !== "PENDING" && order.status !== "PREPARING") {
      return { success: false, error: "Can only remove items from PENDING or PREPARING orders" };
    }

    const itemsToRemove = order.items.filter((i) =>
      orderItemIds.includes(i.id)
    );
    if (itemsToRemove.length === 0) {
      return { success: false, error: "No matching items found" };
    }

    const removedAmount = itemsToRemove.reduce(
      (sum, i) => sum + i.totalPrice,
      0
    );
    const remainingCount = order.items.length - itemsToRemove.length;

    if (remainingCount === 0) {
      // Cancel the entire order
      return cancelCafeOrder(orderId, "All items removed");
    }

    const totals = recomputeCafeOrderTotals(order, -removedAmount);
    const newTotal = totals.totalAmount;

    // Stock restore for removed lines. Only restore lines whose
    // CafeItem still tracks stock (quantity != null currently). If
    // the admin flipped an item from Ready → Prepare since the
    // order was placed, quantity is now null and nothing meaningful
    // can be incremented. Sorted by id so the in-transaction row locks
    // are always taken in the same order as every other stock loop —
    // otherwise a concurrent order deadlocks (Postgres 40P01).
    const removedCafeItemIds = itemsToRemove.map((i) => i.cafeItemId);
    const currentItems = await db.cafeItem.findMany({
      where: { id: { in: removedCafeItemIds } },
      select: { id: true, quantity: true },
    });
    const currentMap = new Map(currentItems.map((c) => [c.id, c]));
    const stockToRestore = itemsToRemove
      .filter((line) => currentMap.get(line.cafeItemId)?.quantity !== null)
      .map((line) => ({ id: line.cafeItemId, quantity: line.quantity }))
      .sort((a, b) => a.id.localeCompare(b.id));

    await db.$transaction(async (tx) => {
      await tx.cafeOrderItem.deleteMany({
        where: { id: { in: orderItemIds }, orderId },
      });
      await tx.cafeOrder.update({
        where: { id: orderId },
        data: totals,
      });
      await tx.cafePayment.updateMany({
        where: { orderId },
        data: { amount: newTotal },
      });
      await tx.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "ITEMS_REMOVED",
          previousAmount: order.totalAmount,
          newAmount: newTotal,
          previousItems: itemsToRemove.map((i) => ({
            name: i.itemName,
            quantity: i.quantity,
          })),
          note: `Removed ${itemsToRemove.length} item(s)`,
        },
      });
      for (const item of stockToRestore) {
        await tx.cafeItem.update({
          where: { id: item.id },
          data: { quantity: { increment: item.quantity } },
        });
      }
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to remove items:", error);
    return { success: false, error: "Failed to remove items" };
  }
}

export async function updateCafeItemQuantity(
  orderId: string,
  orderItemId: string,
  newQuantity: number
) {
  const admin = await requireCafeAdminWithDetails();

  try {
    if (newQuantity < 1) {
      return { success: false, error: "Quantity must be at least 1" };
    }

    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) return { success: false, error: "Order not found" };
    if (order.status !== "PENDING" && order.status !== "PREPARING") {
      return { success: false, error: "Can only edit PENDING or PREPARING orders" };
    }

    const item = order.items.find((i) => i.id === orderItemId);
    if (!item) return { success: false, error: "Item not found in order" };

    const newItemTotal = item.unitPrice * newQuantity;
    const priceDiff = newItemTotal - item.totalPrice;
    const totals = recomputeCafeOrderTotals(order, priceDiff);
    const newOrderTotal = totals.totalAmount;

    // Stock delta. If qty went up, we need to decrement the
    // CafeItem.quantity by the increase (with gte race guard so a
    // concurrent buyer can't take the last one out from under us).
    // If qty went down, we restore the freed units. quantity=null
    // on the live CafeItem means "kitchen-prepared / untracked" —
    // skip both decrement and restore.
    const qtyDelta = newQuantity - item.quantity;
    let stockOp: "increment" | "decrement" | null = null;
    let stockAmount = 0;
    if (qtyDelta !== 0) {
      const live = await db.cafeItem.findUnique({
        where: { id: item.cafeItemId },
        select: { name: true, quantity: true },
      });
      if (live && live.quantity !== null) {
        if (qtyDelta > 0) {
          // Reserve more — use gte guard so we don't oversell.
          const reserved = await db.cafeItem.updateMany({
            where: {
              id: item.cafeItemId,
              quantity: { gte: qtyDelta },
            },
            data: { quantity: { decrement: qtyDelta } },
          });
          if (reserved.count === 0) {
            return {
              success: false,
              error:
                live.quantity === 0
                  ? `${live.name} is out of stock — can't increase quantity`
                  : `Only ${live.quantity} ${live.name} left — try a smaller increase`,
            };
          }
          stockOp = "decrement";
          stockAmount = qtyDelta;
        } else {
          // Free units back to stock.
          stockOp = "increment";
          stockAmount = -qtyDelta;
        }
      }
    }

    try {
      await db.$transaction([
        db.cafeOrderItem.update({
          where: { id: orderItemId },
          data: { quantity: newQuantity, totalPrice: newItemTotal },
        }),
        db.cafeOrder.update({
          where: { id: orderId },
          data: totals,
        }),
        db.cafePayment.updateMany({
          where: { orderId },
          data: { amount: newOrderTotal },
        }),
        db.cafeOrderEditHistory.create({
          data: {
            orderId,
            adminId: admin.id,
            adminUsername: admin.username,
            editType: "QUANTITY_CHANGED",
            previousAmount: order.totalAmount,
            newAmount: newOrderTotal,
            note: `Changed ${item.itemName} quantity from ${item.quantity} to ${newQuantity}`,
          },
        }),
        ...(stockOp === "increment"
          ? [
              db.cafeItem.update({
                where: { id: item.cafeItemId },
                data: { quantity: { increment: stockAmount } },
              }),
            ]
          : []),
      ]);
    } catch (transactionErr) {
      // If the order-side write fails AFTER we already reserved
      // stock above, return the units to the shelf so the counter
      // stays honest.
      if (stockOp === "decrement") {
        await db.cafeItem.update({
          where: { id: item.cafeItemId },
          data: { quantity: { increment: stockAmount } },
        });
      }
      throw transactionErr;
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to update quantity:", error);
    return { success: false, error: "Failed to update quantity" };
  }
}

export async function getCafeOrderEditHistory(orderId: string) {
  await requireCafeAdmin();

  const history = await db.cafeOrderEditHistory.findMany({
    where: { orderId },
    orderBy: { createdAt: "desc" },
  });

  return { history };
}

/**
 * Edit the primary CafePayment row on an order — method, status,
 * amount, UTR, optional refund metadata. Lets the admin reconcile
 * a payment when the customer hands them something different from
 * what was selected at checkout (e.g. customer chose UPI_QR but
 * ended up paying cash). Logs PAYMENT_EDITED in edit history.
 *
 * Amount changes do NOT propagate to the order total — the order
 * total is driven by items; CafePayment.amount tracks how much
 * has been settled. To reconcile a discrepancy use addCafePayment
 * Split instead (see below).
 */
export async function updateCafePayment(
  orderId: string,
  data: {
    method?: PaymentMethod;
    // PARTIAL is the sports-booking advance-payment status; cafe
    // doesn't use it but the enum is shared, so accept the full
    // PaymentStatus union here to match Prisma's type.
    status?:
      | "PENDING"
      | "PARTIAL"
      | "COMPLETED"
      | "FAILED"
      | "REFUNDED";
    /**
     * What was actually taken AT THE COUNTER — not the order total.
     * Correcting this is the whole point of the editor: ring up
     * ₹993 when it was really ₹913 and the ₹80 "pending" is a lie
     * until someone can fix the figure.
     */
    amount?: number;
    /**
     * How that captured amount breaks down. Pass it whenever
     * `amount` changes on a payment that carries a split, or the
     * columns contradict each other (see the guard below). `null`
     * clears the split back to a single-method payment.
     */
    split?: {
      cashAmount?: number;
      upiAmount?: number;
      discountAmount?: number;
    } | null;
    razorpayPaymentId?: string | null;
    utrNumber?: string | null;
    refundReason?: string | null;
  },
) {
  const admin = await requireCafeAdminWithDetails();
  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { payment: true, settlements: { select: { amount: true } } },
    });
    if (!order) return { success: false, error: "Order not found" };
    if (!order.payment) {
      return { success: false, error: "Order has no payment record" };
    }

    if (data.amount !== undefined && data.amount < 0) {
      return { success: false, error: "Payment amount cannot be negative" };
    }

    const prev = order.payment;

    // All the arithmetic and every refusal live in lib/cafe-capture.ts
    // so this action and the admin form apply the same rules, and so
    // tests/cafe-capture.test.ts can pin them without a database. The
    // invariant that matters: a split adds up to the CAPTURED amount,
    // because admin-collections reads those slices straight out as the
    // day's cash and online takings.
    const resolved = resolveCaptureEdit({
      totalAmount: order.totalAmount,
      settledLater: order.settlements.reduce((sum, st) => sum + st.amount, 0),
      prev: {
        amount: prev.amount,
        splitCashAmount: prev.splitCashAmount,
        splitUpiAmount: prev.splitUpiAmount,
        splitDiscountAmount: prev.splitDiscountAmount,
      },
      amount: data.amount,
      split: data.split,
    });
    if (!resolved.ok) return { success: false, error: resolved.error };
    const { amount: nextAmount, split: splitPatch, splitNote } = resolved.value;

    const next: Record<string, unknown> = {};
    if (splitPatch) Object.assign(next, splitPatch);
    if (data.method !== undefined) next.method = data.method;
    if (data.status !== undefined) {
      next.status = data.status;
      if (data.status === "COMPLETED" && !prev.confirmedAt) {
        next.confirmedAt = new Date();
        next.confirmedBy = admin.id;
      }
      if (data.status === "REFUNDED" && !prev.refundedAt) {
        next.refundedAt = new Date();
        next.refundedBy = admin.id;
      }
    }
    if (data.amount !== undefined) next.amount = nextAmount;
    if (data.razorpayPaymentId !== undefined)
      next.razorpayPaymentId = data.razorpayPaymentId;
    if (data.utrNumber !== undefined) next.utrNumber = data.utrNumber;
    if (data.refundReason !== undefined) next.refundReason = data.refundReason;

    // `confirmedAt` is deliberately NOT touched when an existing
    // figure is corrected. A correction moves money between columns,
    // never between days — the same rule the booking ledger holds
    // (gotcha 32). The money was taken when it was taken; only the
    // PENDING → COMPLETED transition above, where there was no date
    // at all, stamps one.

    // Composable note describing what changed — surfaces in the
    // edit-history timeline so the staff can audit who flipped a
    // payment and from what to what.
    const changeNote = [
      data.method && prev.method !== data.method
        ? `method ${prev.method} → ${data.method}`
        : null,
      data.status && prev.status !== data.status
        ? `status ${prev.status} → ${data.status}`
        : null,
      data.amount !== undefined && prev.amount !== nextAmount
        ? `captured ₹${prev.amount} → ₹${nextAmount}`
        : null,
      splitNote,
      data.utrNumber !== undefined && (prev.utrNumber ?? null) !== data.utrNumber
        ? `UTR ${prev.utrNumber ?? "(blank)"} → ${data.utrNumber ?? "(blank)"}`
        : null,
      data.razorpayPaymentId !== undefined &&
      (prev.razorpayPaymentId ?? null) !== data.razorpayPaymentId
        ? `Razorpay ID ${prev.razorpayPaymentId ?? "(blank)"} → ${data.razorpayPaymentId ?? "(blank)"}`
        : null,
    ]
      .filter(Boolean)
      .join(", ");

    if (!changeNote) {
      return { success: true, noop: true };
    }

    await db.$transaction([
      db.cafePayment.update({ where: { id: prev.id }, data: next }),
      db.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "PAYMENT_EDITED",
          previousAmount: prev.amount,
          newAmount: nextAmount,
          note: `Payment edit — ${changeNote}`,
        },
      }),
    ]);

    // Refunding a cafe order must claw back the EARNED_CAFE points the
    // order accrued on completion — otherwise the customer keeps
    // redeemable credit on money that was returned to them.
    // cancelCafeOrder refuses COMPLETED orders, so this REFUNDED branch
    // is the only refund route for exactly the orders that earned.
    // Fires on the transition INTO refunded; revokeCafeRewards is
    // idempotent (a REVOKED row for the order → no-op) so a re-refund
    // or an after() retry can't double-claw. after(): a bare
    // fire-and-forget promise is killed by the serverless freeze.
    if (data.status === "REFUNDED" && prev.status !== "REFUNDED") {
      after(async () => {
        const { revokeCafeRewards } = await import("@/lib/rewards/revoke");
        await revokeCafeRewards(orderId).catch((err) =>
          console.error("[rewards] cafe revoke failed for", orderId, err),
        );
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to update payment:", error);
    return { success: false, error: "Failed to update payment" };
  }
}

/**
 * Mark a cafe order's payment as collected at the counter,
 * optionally splitting the collected amount across multiple
 * tender methods. Mirrors `markRemainderCollected` on the booking
 * side — same shape: `{ cashAmount, upiAmount, discountAmount }`
 * with the three slices summing to order.totalAmount.
 *
 *   - cashAmount + upiAmount + discountAmount must equal
 *     order.totalAmount.
 *   - cashAmount + upiAmount must be > 0 (100%-discount = refund-
 *     shaped, refuse).
 *   - Sets primary CafePayment.method to the dominant slice
 *     (CASH | UPI_QR), stamps splitCashAmount / splitUpiAmount /
 *     splitDiscountAmount, flips status to COMPLETED.
 *   - Logs PAYMENT_COLLECTED in edit history with the split.
 *
 * Used both for one-shot single-method collection ("Cash" button
 * sets cashAmount=total, upi=0, discount=0) and for the three-
 * input split form. The single-method shortcut buttons just call
 * this with one slice populated.
 */
export async function markCafePaymentCollected(
  orderId: string,
  split: {
    cashAmount?: number;
    upiAmount?: number;
    discountAmount?: number;
  },
) {
  const admin = await requireCafeAdminWithDetails();
  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (!order) return { success: false, error: "Order not found" };
    if (!order.payment) {
      return { success: false, error: "Order has no payment record" };
    }
    if (order.status === "CANCELLED") {
      return { success: false, error: "Order is cancelled" };
    }

    const cash = Math.max(0, split.cashAmount ?? 0);
    const upi = Math.max(0, split.upiAmount ?? 0);
    const discount = Math.max(0, split.discountAmount ?? 0);
    const sum = cash + upi + discount;
    const totalDue = order.totalAmount;

    if (Math.abs(sum - totalDue) > 0.01) {
      return {
        success: false,
        error: `Split must sum to ₹${totalDue} (got ₹${sum})`,
      };
    }
    if (cash + upi <= 0) {
      return {
        success: false,
        error: "At least one of cash or UPI must be positive",
      };
    }

    // Dominant slice drives the headline .method field. If only
    // one of cash/upi is positive, use that; if both, pick whichever
    // is larger (consistent with the booking model).
    const dominantMethod: PaymentMethod = upi > cash ? "UPI_QR" : "CASH";

    // Only mark the split columns when actually mixed — keeps the
    // single-method case looking identical to a non-split row.
    const isMixed = (cash > 0 && upi > 0) || discount > 0;

    await db.$transaction([
      db.cafePayment.update({
        where: { id: order.payment.id },
        data: {
          method: dominantMethod,
          status: "COMPLETED",
          confirmedAt: order.payment.confirmedAt ?? new Date(),
          confirmedBy: order.payment.confirmedBy ?? admin.id,
          splitCashAmount: isMixed ? cash : null,
          splitUpiAmount: isMixed ? upi : null,
          splitDiscountAmount: isMixed && discount > 0 ? discount : null,
        },
      }),
      db.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "PAYMENT_COLLECTED",
          previousAmount: order.payment.amount,
          newAmount: totalDue,
          note: isMixed
            ? `Collected ₹${totalDue} — Cash ₹${cash}, UPI ₹${upi}${
                discount > 0 ? `, Discount ₹${discount}` : ""
              }`
            : `Collected ₹${totalDue} via ${dominantMethod}`,
        },
      }),
    ]);

    return { success: true };
  } catch (error) {
    console.error("Failed to mark cafe payment collected:", error);
    return { success: false, error: "Failed to mark collected" };
  }
}

/**
 * Re-attribute the already-collected payment's split between
 * cash, UPI, and discount. Mirrors the booking-side
 * `updateRemainderSplit`. Used when admin realises the initial
 * collection entry was wrong (typed cash instead of UPI etc).
 *
 *   - cashAmount + upiAmount + discountAmount must equal
 *     order.totalAmount.
 *   - cashAmount + upiAmount must be > 0.
 *   - Doesn't flip the payment status (already COMPLETED) — just
 *     rewrites the slices and the dominant .method field.
 *   - Logs PAYMENT_SPLIT_UPDATED with the diff.
 */
export async function updateCafePaymentSplit(
  orderId: string,
  split: {
    cashAmount?: number;
    upiAmount?: number;
    discountAmount?: number;
  },
) {
  const admin = await requireCafeAdminWithDetails();
  try {
    const order = await db.cafeOrder.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (!order) return { success: false, error: "Order not found" };
    if (!order.payment) {
      return { success: false, error: "Order has no payment record" };
    }
    // PARTIAL counts too: a part-paid order's counter money is just as
    // real, and refusing it here was why a half-paid order had no way to
    // correct how its collection was tendered.
    if (
      order.payment.status !== "COMPLETED" &&
      order.payment.status !== "PARTIAL"
    ) {
      return {
        success: false,
        error: "Can only edit the split on a collected payment",
      };
    }

    const cash = Math.max(0, split.cashAmount ?? 0);
    const upi = Math.max(0, split.upiAmount ?? 0);
    const discount = Math.max(0, split.discountAmount ?? 0);
    const sum = cash + upi + discount;
    // The slices describe what was taken AT THE COUNTER, so they add up
    // to CafePayment.amount — not to the order total. On a fully-paid
    // order the two are the same number, which is why summing to the
    // total looked right. They part company the moment an order is
    // part-paid, or settled later: the counter row keeps its original
    // figure while the balance arrives as settlement rows, so demanding
    // the total here would have inflated the cash/UPI columns that
    // admin-collections reads straight out as the day's takings.
    const captured = order.payment.amount;

    if (Math.abs(sum - captured) > 0.01) {
      return {
        success: false,
        error: `Split must sum to the captured ₹${captured} (got ₹${sum})`,
      };
    }
    if (cash + upi <= 0) {
      return {
        success: false,
        error: "At least one of cash or UPI must be positive",
      };
    }

    // No-op detection
    const prevCash = order.payment.splitCashAmount ?? 0;
    const prevUpi = order.payment.splitUpiAmount ?? 0;
    const prevDiscount = order.payment.splitDiscountAmount ?? 0;
    if (prevCash === cash && prevUpi === upi && prevDiscount === discount) {
      return { success: true, noop: true };
    }

    const dominantMethod: PaymentMethod = upi > cash ? "UPI_QR" : "CASH";
    const isMixed = (cash > 0 && upi > 0) || discount > 0;

    await db.$transaction([
      db.cafePayment.update({
        where: { id: order.payment.id },
        data: {
          method: dominantMethod,
          splitCashAmount: isMixed ? cash : null,
          splitUpiAmount: isMixed ? upi : null,
          splitDiscountAmount: isMixed && discount > 0 ? discount : null,
        },
      }),
      db.cafeOrderEditHistory.create({
        data: {
          orderId,
          adminId: admin.id,
          adminUsername: admin.username,
          editType: "PAYMENT_SPLIT_UPDATED",
          previousAmount: order.payment.amount,
          newAmount: order.payment.amount,
          note: `Split re-attributed — Cash ₹${prevCash} → ₹${cash}, UPI ₹${prevUpi} → ₹${upi}, Discount ₹${prevDiscount} → ₹${discount}`,
        },
      }),
    ]);

    return { success: true };
  } catch (error) {
    console.error("Failed to update cafe payment split:", error);
    return { success: false, error: "Failed to update split" };
  }
}
