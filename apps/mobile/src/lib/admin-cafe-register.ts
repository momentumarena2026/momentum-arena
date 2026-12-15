import { request } from "./admin-api";

/**
 * Register → Orders, on the phone.
 *
 * The cafe's daily sales are written by hand in a book on the counter.
 * This photographs a page, reads it, and hands back rows to check before
 * anything is created — the phone being the obvious place for it, since
 * the book and the camera are already in the same room.
 *
 * ── Why there is no transcribed item text here any more ──────────────
 *
 * The reader is in-house and geometric: it finds the ruled grid, reads
 * the price against the sixteen the menu can produce, and picks the item
 * from what that price allows (see lib/cafe-register/candidates.ts in
 * the web app). It never transcribes the item column — it matches the
 * cell's shape against cells an admin has already labelled — so there is
 * no "as written" string to show. The cropped handwriting comes back
 * instead, which is better for checking anyway: the admin reads the pen
 * strokes rather than somebody's guess at them.
 */

/** How a row's item was arrived at. */
export type RegisterSource = "price-only" | "learned" | "none";

export type RegisterRow = {
  /** Position on the page. The key the confirm step pairs its decision
   *  with — the server holds the descriptors against this index and the
   *  phone never carries them. */
  index: number;
  cafeItemId: string | null;
  itemName: string | null;
  source: RegisterSource;
  confidence: number;
  /** The items this row's price allows. What the picker should offer. */
  candidates: RegisterMenuItem[];
  qty: number;
  writtenPrice: number | null;
  /** Whether the figure was read as a line total or a unit price. */
  priceReading: "line-total" | "unit" | "unknown";
  payment: "CASH" | "UPI_QR" | null;
  /** Set when the written figure disagrees with the menu's own price. */
  priceWarning: { expected: number; written: number } | null;
  /** PNG data URL of the handwritten item cell. */
  itemCrop: string | null;
};

export type RegisterMenuItem = { id: string; name: string; price: number };

/** One labelled cell the reader has been taught. */
export type RegisterSample = {
  id: string;
  cafeItemId: string;
  itemName: string;
  crop: string | null;
};

export async function fetchRegisterSetup(): Promise<{
  menu: RegisterMenuItem[];
  samples: RegisterSample[];
}> {
  return request("/api/mobile/admin/cafe-register", { method: "GET" });
}

export async function extractRegister(imageDataUrl: string): Promise<{
  uploadId: string | null;
  rows: RegisterRow[];
  autoMatched: number;
  error: string | null;
  latencyMs: number;
  pagePng: string | null;
  taught: { items: number; prices: number; quantities: number };
}> {
  return request("/api/mobile/admin/cafe-register", {
    method: "POST",
    body: { imageDataUrl },
  });
}

export async function confirmRegister(input: {
  uploadId: string | null;
  rows: {
    index: number;
    cafeItemId: string;
    qty: number;
    payment: "CASH" | "UPI_QR";
    /** The figure in the Price column as confirmed. Not used to charge —
     *  the order is priced from the menu — but it labels the price
     *  cell's descriptor, which is what makes the next page readable. */
    writtenPrice: number | null;
    corrected: boolean;
  }[];
  /** IST day this register page covers, "YYYY-MM-DD". Omit for today. */
  orderDate?: string;
}): Promise<{
  success: boolean;
  created: number;
  failed: number;
  learned: number;
  error?: string;
}> {
  return request("/api/mobile/admin/cafe-register/confirm", {
    method: "POST",
    body: input,
  });
}
