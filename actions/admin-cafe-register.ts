"use server";

import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { planRegisterOrders } from "@/lib/cafe-register/order-plan";
import {
  extractRegisterPage,
  learnFromPage,
  loadMenuWithHistory,
  type ExtractResult,
} from "@/lib/cafe-register/pipeline";
import { SIGNATURE_VERSION } from "@/lib/cafe-register/signature";
import { type MenuItem } from "@/lib/cafe-register/match";
import { adminCreateCafeOrder } from "@/actions/admin-cafe-orders";
import { resolveOrderDate } from "@/lib/cafe-order-date";
import { istDateKey } from "@/lib/ist";

/**
 * Photograph of the register in, reviewed orders out.
 *
 * Three steps, deliberately separate: read the page, narrow each row to
 * the items its price allows, then let a human approve. Nothing is
 * created from a photograph alone — these rows are real money against
 * real tills, and the value of the feature is saving the typing, not
 * skipping the checking.
 *
 * ── Why there is no AI model behind this any more ────────────────────
 *
 * It used to call a hosted multimodal model, and that was the wrong
 * shape for this page as well as a dependency. Four items on this menu
 * exist at more than one price under the SAME name — Sprite and Thums
 * Up at ₹20, ₹50 and ₹85; Fanta at two; Water bottle at two — so
 * reading the handwriting cannot decide which was sold, however well it
 * is read. The price can. The reader is therefore geometric and local:
 * find the ruled grid, read the price against the sixteen the menu can
 * produce, and choose the item from what that price allows.
 *
 * The learning is the same shape it always was, and lives in
 * CafeCellSample: every approved row stores the cell's descriptor
 * against what the human said it was, and the next page matches by
 * nearest neighbour. No model file, no training step, no inference
 * service — the admin confirming a row IS the update.
 */

const PERMISSION = "MANAGE_CAFE_ORDERS";

// ReviewRow and ExtractResult live with the reader, in
// lib/cafe-register/pipeline.ts, and callers import them FROM THERE.
//
// They are deliberately not re-exported here. A `"use server"` module
// may export nothing but async functions — types included — and a
// `export type { … }` re-export is not erased the way a locally
// declared `interface` is: the transform enumerates it as a real
// export and the build fails on a symbol that does not exist at
// runtime. It fails at build and never at `tsc`, which is what makes it
// worth a comment. See gotcha 37 in docs/PROJECT-CONTEXT.md.

/** The menu, for the review table's per-row dropdown. */
export async function getCafeMenuOptions(): Promise<MenuItem[]> {
  await requireAdmin(PERMISSION);
  // Same loader the reader uses, so the dropdown the admin sees is
  // ordered by the same sales history the reader reasoned with.
  return loadMenuWithHistory();
}

/**
 * Read a photographed page and narrow each row to its candidates.
 *
 * `imageDataUrl` is a data: URL rather than a hosted file — a page of
 * the day's takings should not need to be publicly reachable, and now
 * that nothing leaves this server it never is.
 */
export async function extractRegisterImage(
  imageDataUrl: string,
): Promise<ExtractResult> {
  const admin = await requireAdmin(PERMISSION);
  return extractRegisterPage(imageDataUrl, admin.id);
}

export interface ConfirmRow {
  /** Which read row this is. Pairs the admin's decision with the
   *  descriptor the server measured. */
  index: number;
  cafeItemId: string;
  qty: number;
  payment: "CASH" | "UPI_QR" | "UNPAID";
  /**
   * The booking slot the admin read off the Time cell, for an unpaid
   * row. The register names a customer by when they were playing
   * rather than by name, so this is the only handle on who owes the
   * money. Null on a paid row, where nobody needs it.
   */
  writtenTime?: string | null;
  /**
   * The sport tag from the item cell — (P), (C), (CP), (F). A time
   * alone does not name a customer: the cricket ground, the football
   * turf and the pickleball court can all be booked for the same
   * hour. Sport plus slot is how the register addresses somebody.
   */
  sport?: string | null;
  /**
   * The figure written in the Price column, as the admin confirmed or
   * typed it. Not used for money — the order is priced from the menu —
   * but it is the LABEL for the price cell's descriptor, and so the
   * thing that makes the next page's prices readable.
   */
  writtenPrice: number | null;
  /** True when the admin changed the item the reader proposed. */
  corrected: boolean;
}

/**
 * Create the orders the admin approved, and learn from every row.
 *
 * One order per row. The register is a running list of individual
 * counter sales, so that is the honest reading of it — grouping rows by
 * time would invent a basket nobody rang up, and the times on the page
 * are the customer's booking slot rather than the moment of sale.
 *
 * Orders go through adminCreateCafeOrder, the same path the walk-in POS
 * uses. Nothing about payments, totals or stock is reimplemented here.
 */
/**
 * The note left on an unpaid register order.
 *
 * Written so somebody reading the order a week later knows why it is
 * outstanding without going back to the paper. The time column is
 * included when the page carried one, because that is the only handle
 * on WHO owes it — the register identifies a customer by the slot they
 * were playing, not by name.
 */
function dueNote(rows: { writtenTime?: string | null; sport?: string | null }[]): string {
  // Slot and sport together, because neither alone names anybody:
  // several courts run the same hour, so "7–8 pm" could be any of
  // three bookings, and "Pickleball" could be any hour of the day.
  const who = [
    ...new Set(
      rows
        .map((r) => [r.sport, r.writtenTime].filter(Boolean).join(" "))
        .filter((x) => x.length > 0),
    ),
  ];
  const where = who.length ? ` Booked: ${who.join("; ")}.` : "";
  return (
    `Unpaid on the register — neither Cash nor Online was ticked for ` +
    `${rows.length} row${rows.length === 1 ? "" : "s"}.${where} ` +
    `Collect at the venue.`
  );
}

export async function confirmRegisterOrders(input: {
  uploadId: string | null;
  rows: ConfirmRow[];
  /**
   * The IST day this register page covers, "YYYY-MM-DD". Omitted =
   * today.
   *
   * One date for the whole upload, not one per row, because a page of
   * the paper register IS a day — that is the unit the book is kept in.
   *
   * Deliberately NOT derived from the rows' time column. That column is
   * the customer's booking slot, not the moment of sale, so reading a
   * sale time out of it would be inventing one. The orders land at
   * midday IST on the chosen day; see istNoonUtc.
   */
  orderDate?: string;
  /**
   * How to file the page. "per-row" is one order per line, which is
   * what the book literally records; "combined" is one order for the
   * whole page, which is how this venue's cafe orders have actually
   * been kept. Defaults to per-row, the behaviour before the choice
   * existed. See lib/cafe-register/order-plan.ts.
   */
  grouping?: "per-row" | "combined";
}): Promise<{
  success: boolean;
  created: number;
  failed: number;
  learned: number;
  error?: string;
}> {
  const admin = await requireAdmin(PERMISSION);
  const rows = input.rows.filter((r) => r.cafeItemId && r.qty > 0);
  if (rows.length === 0) {
    return { success: false, created: 0, failed: 0, learned: 0, error: "Nothing to create." };
  }

  // Up front, once. adminCreateCafeOrder validates it too, but it is
  // called once PER ROW — a bad date would otherwise come back as
  // twelve identical row failures and no usable message.
  const dateCheck = resolveOrderDate(input.orderDate, istDateKey(new Date()));
  if (!dateCheck.ok) {
    return { success: false, created: 0, failed: 0, learned: 0, error: dateCheck.error };
  }

  let created = 0;
  let failed = 0;
  const orderIds: string[] = [];
  // Only rows whose order actually got made are worth learning from. A
  // row that failed on an unavailable item may well have been read
  // wrong, and teaching the matcher from it would make the same
  // mistake easier next time.
  const madeIt: ConfirmRow[] = [];

  const plan = planRegisterOrders(rows, input.grouping ?? "per-row");

  for (const order of plan) {
    try {
      // An UNPAID group is filed as "took the food, pays later": the
      // order is real, the stock moves, and the whole total becomes a
      // balance the admin can chase. adminCreateCafeOrder lands that
      // as PARTIAL/0 rather than PENDING on purpose — PENDING is the
      // abandoned-checkout state and is excluded from the who-owes-us
      // list, so a genuine counter due filed under it would never be
      // chased. See collectLater there.
      //
      // A payment METHOD is still required by the signature even when
      // nothing was collected, and nothing is collected here, so the
      // value is inert. CASH is passed as the placeholder because that
      // is what a counter due is settled in when somebody finally pays
      // it at the till.
      const unpaid = order.payment === "UNPAID";
      const res = await adminCreateCafeOrder({
        items: order.items,
        paymentMethod: unpaid ? "CASH" : (order.payment as "CASH" | "UPI_QR"),
        collectLater: unpaid || undefined,
        note: unpaid ? dueNote(order.rows) : undefined,
        orderDate: input.orderDate,
      });
      // Created one at a time on purpose, in BOTH modes: a page of
      // twelve sales must not become all-or-nothing, and a single
      // unavailable item should not cost the other eleven.
      //
      // The unit of failure differs with the mode, and that is the
      // honest trade rather than an oversight. Per row, one bad item
      // loses one sale. Combined, it loses that payment method's whole
      // group — because the order is the thing being created, and
      // there is no half of it to keep. `failed` therefore counts
      // ORDERS not made, and the rows in a failed group are left
      // untaught.
      if ((res as { success?: boolean })?.success === false) failed++;
      else {
        created++;
        madeIt.push(...order.rows);
        const id = (res as { order?: { id?: string } })?.order?.id;
        if (id) orderIds.push(id);
      }
    } catch {
      failed++;
    }
  }

  const learned = await learnFromPage(input.uploadId, madeIt, admin.id);

  if (input.uploadId) {
    await db.cafeRegisterUpload
      .update({
        where: { id: input.uploadId },
        data: {
          createdOrderIds: orderIds,
          correctedCount: rows.filter((r) => r.corrected).length,
        },
      })
      .catch(() => null);
  }

  revalidatePath("/admin/cafe-orders");
  revalidatePath("/admin/cafe-register");
  return { success: created > 0, created, failed, learned };
}

export interface SampleRow {
  id: string;
  kind: string;
  label: string;
  itemName: string | null;
  crop: string | null;
  createdAt: Date;
}

/**
 * What the reader has been taught, newest first.
 *
 * Shown as pictures, not as text. The whole point of a nearest-
 * neighbour matcher is that a human can audit it — "these four crops
 * are what it thinks Lays Chips looks like" is checkable in a glance,
 * and a mislabelled one is obvious and removable.
 */
export async function listCellSamples(kind = "ITEM"): Promise<SampleRow[]> {
  await requireAdmin(PERMISSION);
  const rows = await db.cafeCellSample.findMany({
    where: { kind, version: SIGNATURE_VERSION },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, kind: true, label: true, crop: true, createdAt: true },
  });
  const itemIds = [...new Set(rows.filter((r) => r.kind === "ITEM").map((r) => r.label))];
  const items = itemIds.length
    ? await db.cafeItem.findMany({
        where: { id: { in: itemIds } },
        select: { id: true, name: true, price: true },
      })
    : [];
  const names = new Map(items.map((i) => [i.id, `${i.name} · ₹${i.price}`]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: r.label,
    itemName: r.kind === "ITEM" ? (names.get(r.label) ?? "(deleted item)") : r.label,
    crop: r.crop,
    createdAt: r.createdAt,
  }));
}

/** Forget one taught cell. For when a row was confirmed wrong and the
 *  matcher has been learning from the mistake. */
export async function deleteCellSample(
  id: string,
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin(PERMISSION);
  try {
    await db.cafeCellSample.delete({ where: { id } });
  } catch {
    return { success: false, error: "Couldn't remove that." };
  }
  revalidatePath("/admin/cafe-register");
  return { success: true };
}

export interface AliasRow {
  id: string;
  term: string;
  itemName: string;
  seenCount: number;
  source: string;
}

/**
 * The text shorthand the old reader was taught.
 *
 * Kept, and no longer used for matching. The reader does not transcribe
 * the item column any more, so there is no text to look a term up by —
 * CafeCellSample is where learning goes now. These rows are left in
 * place because they are a record of which shorthand the staff actually
 * use, which is worth having when reading a page by hand, and because
 * deleting a table to tidy up is how you lose the one thing you needed.
 */
export async function listCafeAliases(): Promise<AliasRow[]> {
  await requireAdmin(PERMISSION);
  const rows = await db.cafeItemAlias.findMany({
    orderBy: [{ seenCount: "desc" }, { term: "asc" }],
    take: 200,
    select: {
      id: true,
      term: true,
      seenCount: true,
      source: true,
      cafeItem: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    term: r.term,
    itemName: r.cafeItem?.name ?? "(deleted item)",
    seenCount: r.seenCount,
    source: r.source,
  }));
}

/** Forget a mapping. */
export async function deleteCafeAlias(
  id: string,
): Promise<{ success: boolean; error?: string }> {
  await requireAdmin(PERMISSION);
  try {
    await db.cafeItemAlias.delete({ where: { id } });
  } catch {
    return { success: false, error: "Couldn't remove that." };
  }
  revalidatePath("/admin/cafe-register");
  return { success: true };
}

export interface RegisterUploadRow {
  id: string;
  createdAt: Date;
  rowCount: number;
  autoMatchedCount: number;
  correctedCount: number;
  uploadedBy: string | null;
  error: string | null;
  orders: {
    id: string;
    orderNumber: string;
    totalAmount: number;
    itemCount: number;
    method: string | null;
    createdAt: Date;
  }[];
  /** Orders this page made that have since been deleted. */
  missingOrders: number;
}

/**
 * Every page ever read, and what each one actually produced.
 *
 * The upload row already recorded `createdOrderIds` and nothing ever
 * showed them, so "what did that page create?" could only be answered
 * by scrolling the whole cafe-orders list and guessing by timestamp.
 * That is the question anyone asks after confirming a page — above all
 * after confirming one by mistake.
 *
 * Orders are looked up by id rather than trusted from the array, so a
 * deleted order shows as missing instead of as a dangling id. A page
 * whose orders were all removed is exactly the page someone needs to
 * find.
 */
export async function listRegisterUploads(limit = 50): Promise<RegisterUploadRow[]> {
  await requireAdmin(PERMISSION);

  const uploads = await db.cafeRegisterUpload.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      createdAt: true,
      rowCount: true,
      autoMatchedCount: true,
      correctedCount: true,
      createdOrderIds: true,
      uploadedByAdminId: true,
      error: true,
    },
  });

  const orderIds = [...new Set(uploads.flatMap((u) => u.createdOrderIds))];
  const adminIds = [...new Set(uploads.map((u) => u.uploadedByAdminId).filter(Boolean))] as string[];

  const [orders, admins] = await Promise.all([
    orderIds.length
      ? db.cafeOrder.findMany({
          where: { id: { in: orderIds } },
          select: {
            id: true,
            orderNumber: true,
            totalAmount: true,
            createdAt: true,
            payment: { select: { method: true } },
            _count: { select: { items: true } },
          },
        })
      : [],
    adminIds.length
      ? db.adminUser.findMany({
          where: { id: { in: adminIds } },
          select: { id: true, username: true },
        })
      : [],
  ]);

  const byId = new Map(orders.map((o) => [o.id, o]));
  const adminName = new Map(admins.map((a) => [a.id, a.username]));

  return uploads.map((u) => {
    const found = u.createdOrderIds.map((id) => byId.get(id)).filter(Boolean);
    return {
      id: u.id,
      createdAt: u.createdAt,
      rowCount: u.rowCount,
      autoMatchedCount: u.autoMatchedCount,
      correctedCount: u.correctedCount,
      uploadedBy: u.uploadedByAdminId ? (adminName.get(u.uploadedByAdminId) ?? null) : null,
      error: u.error,
      orders: found.map((o) => ({
        id: o!.id,
        orderNumber: o!.orderNumber,
        totalAmount: o!.totalAmount,
        itemCount: o!._count.items,
        method: o!.payment?.method ?? null,
        createdAt: o!.createdAt,
      })),
      missingOrders: u.createdOrderIds.length - found.length,
    };
  });
}
