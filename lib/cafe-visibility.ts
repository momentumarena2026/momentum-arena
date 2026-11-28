import type { Prisma } from "@prisma/client";

/**
 * The one definition of "a customer may see this menu item".
 *
 * Two independent flags gate it, and both must be true:
 *
 *   isAvailable       — we sell this at all. Flipping it false is
 *                       also how "delete" works (a soft-delete that
 *                       keeps historical CafeOrderItem rows intact),
 *                       so false pulls the item from EVERY path,
 *                       admin walk-in ordering included.
 *   isCustomerVisible — customers may see it. False = counter-only:
 *                       staff can still sell it from the admin
 *                       create-order screens, but it never appears
 *                       on /cafe, in the app's Cafe tab or on the
 *                       printable menu, and the customer order paths
 *                       refuse it.
 *
 * Every customer-facing query spreads this instead of writing the
 * booleans out, so adding a third rule later is one edit rather than
 * a grep. Admin queries deliberately do NOT use it — they filter on
 * `isAvailable` alone, which is what lets a hidden item still be sold
 * at the counter.
 *
 * Kept as a function rather than a shared object literal so callers
 * can't mutate a module-level `where` out from under each other.
 */
export function customerVisibleCafeItem(): Prisma.CafeItemWhereInput {
  return { isAvailable: true, isCustomerVisible: true };
}

/**
 * Same rule applied to an already-fetched row — for the paths that
 * load items by id first (cart validation, payment-intent capture)
 * and need to name the offending item in the error.
 */
export function isCafeItemCustomerVisible(item: {
  isAvailable: boolean;
  isCustomerVisible: boolean;
}): boolean {
  return item.isAvailable && item.isCustomerVisible;
}
