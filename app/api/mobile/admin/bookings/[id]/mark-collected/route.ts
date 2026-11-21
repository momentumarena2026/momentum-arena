import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import { markRemainderCollected } from "@/actions/admin-booking";

/**
 * POST /api/mobile/admin/bookings/[id]/mark-collected
 * body: { cashAmount, upiAmount, discountAmount?, receivedAt? }
 *
 * Mark the venue-side remainder of a partial-payment booking as
 * collected. The split has three legs — cash, UPI QR, and an
 * optional on-the-spot discount the floor staff can apply (e.g. a
 * goodwill cut for a regular). Each leg can be 0 individually, but
 * cash + UPI + discount must equal the remainder owed AND at least
 * one of cash/UPI must be > 0 (a 100% discount at collection is a
 * refund-shaped operation, not a remainder collection).
 *
 * `receivedAt` ("YYYY-MM-DD", IST) back-dates the money to the day it
 * actually changed hands — the balance is often handed over at the
 * counter and recorded later. Omitted means now, which is what every
 * client sent before the field existed.
 *
 * `markRemainderCollected` does the validation, so we just pass
 * through. `discountAmount` defaults to 0 when omitted, preserving
 * the previous body shape for older clients.
 */
const Body = z.object({
  cashAmount: z.number().int().nonnegative(),
  upiAmount: z.number().int().nonnegative(),
  discountAmount: z.number().int().nonnegative().optional(),
  // Shape only. Whether the date is real, in the past, and after the
  // booking was made is the action's call, so there is one answer for
  // the app and the web form both.
  receivedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "receivedAt must be YYYY-MM-DD")
    .optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_BOOKINGS");
  if ("error" in gate) return gate.error;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          "cashAmount, upiAmount and (optional) discountAmount must be non-negative integers, receivedAt YYYY-MM-DD",
      },
      { status: 400 },
    );
  }

  const { id } = await params;
  const result = await markRemainderCollected(
    id,
    {
      cashAmount: parsed.data.cashAmount,
      upiAmount: parsed.data.upiAmount,
      discountAmount: parsed.data.discountAmount ?? 0,
      receivedAt: parsed.data.receivedAt,
    },
  );
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
