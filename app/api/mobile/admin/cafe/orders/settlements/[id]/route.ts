import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import {
  deleteCafeSettlement,
  updateCafeSettlement,
} from "@/actions/admin-cafe-due";

/**
 * One catch-up instalment on a cafe order.
 *
 * POST corrects it, DELETE removes it. Both call the same actions the
 * web due panel calls, so the ceiling (counter + every instalment
 * never exceeds the bill), the "money cannot arrive before the sale"
 * guard, the shared date parser and the payment-status reconciliation
 * are applied once rather than restated per surface.
 *
 * Keyed by settlement id rather than nested under the order: the id is
 * unique and the action resolves the order from it, so the route
 * cannot be called with a settlement that belongs to a different one.
 */
const Body = z.object({
  cashAmount: z.number().finite().nonnegative(),
  upiAmount: z.number().finite().nonnegative(),
  receivedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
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

  const { id } = await params;
  const result = await updateCafeSettlement({
    settlementId: id,
    ...parsed.data,
  });
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, dueAmount: result.dueAmount });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  const { id } = await params;
  const result = await deleteCafeSettlement(id);
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, dueAmount: result.dueAmount });
}
