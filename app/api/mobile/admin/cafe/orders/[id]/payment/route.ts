import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import { updateCafePayment } from "@/actions/admin-cafe-orders";
import type { PaymentMethod } from "@prisma/client";

/**
 * The cafe order's payment row, for the app's Edit Payment sheet.
 *
 * GET returns the figures the sheet needs and cannot get from the
 * order row it was handed: the CAPTURED amount (not the order total —
 * on a part-paid order they differ, and that gap is the pending
 * money), the split slices, and the gateway refs. `settledLater` comes
 * along because it caps how far the captured figure can be raised.
 *
 * POST is the same `updateCafePayment` action the web modal calls, so
 * the ceiling, the "a split adds up to the captured amount" invariant
 * and the history entry are shared rather than restated. See
 * lib/cafe-capture.ts for the rules and gotcha 35 for why they exist.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  const { id } = await params;
  const order = await db.cafeOrder.findUnique({
    where: { id },
    select: {
      totalAmount: true,
      payment: {
        select: {
          method: true,
          status: true,
          amount: true,
          splitCashAmount: true,
          splitUpiAmount: true,
          splitDiscountAmount: true,
          razorpayPaymentId: true,
          utrNumber: true,
        },
      },
      settlements: { select: { amount: true } },
    },
  });
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  return NextResponse.json({
    totalAmount: order.totalAmount,
    settledLater: order.settlements.reduce((sum, s) => sum + s.amount, 0),
    payment: order.payment,
  });
}

const Body = z.object({
  method: z
    .enum(["CASH", "UPI_QR", "RAZORPAY", "PHONEPE", "FREE"])
    .optional(),
  status: z
    .enum(["PENDING", "PARTIAL", "COMPLETED", "FAILED", "REFUNDED"])
    .optional(),
  amount: z.number().finite().optional(),
  // `null` clears the split back to a single-method collection.
  split: z
    .object({
      cashAmount: z.number().finite().nonnegative().optional(),
      upiAmount: z.number().finite().nonnegative().optional(),
      discountAmount: z.number().finite().nonnegative().optional(),
    })
    .nullable()
    .optional(),
  razorpayPaymentId: z.string().nullable().optional(),
  utrNumber: z.string().nullable().optional(),
  note: z.string().optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }
  const { note, ...patch } = parsed.data;

  const { id } = await params;
  const result = await updateCafePayment(id, {
    ...patch,
    method: patch.method as PaymentMethod | undefined,
    // The action stores the audit note on refundReason, the same field
    // the web modal writes to.
    ...(note && note.trim() ? { refundReason: note.trim() } : {}),
  });
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
