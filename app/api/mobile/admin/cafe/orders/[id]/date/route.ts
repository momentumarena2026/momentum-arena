import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import { updateCafeOrderDate } from "@/actions/admin-cafe-orders";

/**
 * POST /api/mobile/admin/cafe/orders/[id]/date
 * body: { dateKey: "YYYY-MM-DD" }
 *
 * Same action the web order page calls, so the two columns that move
 * together (CafeOrder.createdAt and CafePayment.confirmedAt), the
 * "a balance cannot predate its sale" guard and the history entry are
 * shared rather than restated. The shape of the string is checked here
 * only to reject obvious junk early; the real date validation lives in
 * `resolveOrderDate`, which a second copy here could only drift from.
 */
const Body = z.object({ dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Order date must look like 2026-11-10" },
      { status: 400 },
    );
  }

  const { id } = await params;
  const result = await updateCafeOrderDate(id, parsed.data.dateKey);
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, dateKey: result.dateKey });
}
