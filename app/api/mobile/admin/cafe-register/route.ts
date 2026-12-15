import { NextRequest, NextResponse } from "next/server";
import { requireMobileAdmin } from "@/lib/mobile-admin-guard";
import { db } from "@/lib/db";
import { extractRegisterPage } from "@/lib/cafe-register/pipeline";
import { SIGNATURE_VERSION } from "@/lib/cafe-register/signature";

export const dynamic = "force-dynamic";
// Reading a page is a few seconds of image processing: a local-mean
// threshold over the whole page, a skew search, then a descriptor per
// cell. Comfortably inside this, but not inside the 10s default.
export const maxDuration = 60;

/**
 * GET  — the menu and what the reader has been taught, for the review table.
 * POST — read one photographed register page.
 *
 * The phone is the right place for this: the register is a paper book on
 * the counter, and the camera is already in the room. The web page does
 * the same thing for someone sitting at a desk with a scan.
 *
 * Both surfaces call extractRegisterPage. The reading, the price
 * narrowing and the upload bookkeeping used to be written out twice —
 * once here and once in the server action — which is the drift this
 * repo keeps parity tests to prevent. Now only the authentication
 * differs: a bearer token here, a cookie session there.
 */
export async function GET(request: NextRequest) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  const [menu, taught] = await Promise.all([
    db.cafeItem.findMany({
      where: { isAvailable: true },
      select: { id: true, name: true, price: true },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.cafeCellSample.findMany({
      where: { kind: "ITEM", version: SIGNATURE_VERSION },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, label: true, crop: true },
    }),
  ]);

  const names = new Map(menu.map((m) => [m.id, `${m.name} · ₹${m.price}`]));
  return NextResponse.json({
    menu,
    samples: taught.map((t) => ({
      id: t.id,
      cafeItemId: t.label,
      itemName: names.get(t.label) ?? "(deleted item)",
      crop: t.crop,
    })),
  });
}

export async function POST(request: NextRequest) {
  const gate = await requireMobileAdmin(request, "MANAGE_CAFE_ORDERS");
  if ("error" in gate) return gate.error;

  let body: { imageDataUrl?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const imageDataUrl = body.imageDataUrl ?? "";
  if (!imageDataUrl.startsWith("data:image/")) {
    return NextResponse.json({ error: "No image received" }, { status: 400 });
  }

  const result = await extractRegisterPage(imageDataUrl, gate.admin.id);
  return NextResponse.json(result);
}
