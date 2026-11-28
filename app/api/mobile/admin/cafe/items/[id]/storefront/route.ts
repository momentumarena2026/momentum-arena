import { NextRequest, NextResponse } from "next/server";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import { toggleCafeItemCustomerVisibility } from "@/actions/admin-cafe";

/**
 * POST /api/mobile/admin/cafe/items/[id]/storefront
 *
 * Toggles `isCustomerVisible` — the "On menu" switch beside the
 * availability one on the web /admin/cafe-menu card.
 *
 * This is NOT the availability toggle (that lives at
 * ../availability). Turning this off leaves the item fully sellable
 * from the admin create-order screens; it only removes it from the
 * customer surfaces. Kept as its own route for the same reason the
 * availability toggle is: the server inverts the stored value, so two
 * phones toggling at once can't write a stale state, and the response
 * carries the new value for the optimistic UI to settle against.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_MENU");
  if ("error" in gate) return gate.error;

  const { id } = await params;
  const result = await toggleCafeItemCustomerVisibility(id);
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({
    ok: true,
    isCustomerVisible: result.isCustomerVisible,
  });
}
