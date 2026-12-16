/**
 * The cafe menu as production held it on 2026-12-16.
 *
 * Used ONLY to turn a page transcript into a menu item when building
 * the taught samples — never at runtime, and never as a source of
 * truth about what is on sale. It is here so that
 * build-cafe-register-samples.ts needs no database: generating the
 * descriptors needs sharp, inserting them needs a connection, and
 * keeping those two halves apart is what lets the first run anywhere.
 *
 * The SEEDER resolves each sample against the live `CafeItem` table by
 * name and price, so a menu that has moved on since this snapshot
 * makes the seeder complain rather than silently mislabel.
 *
 * Worth noticing while reading it, and all three were reported to the
 * owner: "Thums Up" exists at four prices and "Sprite" at three;
 * "Water bottle" at 5 and "Water Bottle" at 20 are two rows differing
 * only in case; and "Diet Coke" at 50 appears twice, once available
 * and once not.
 */
export type MenuSnapshotRow = { name: string; price: number; isAvailable: boolean };

export const MENU_SNAPSHOT: MenuSnapshotRow[] = [
  { name: "Glass", price: 2, isAvailable: true },
  { name: "Water bottle", price: 5, isAvailable: true },
  { name: "Maaza", price: 9, isAvailable: false },
  { name: "Banta Jeera", price: 10, isAvailable: true },
  { name: "Coca Cola", price: 20, isAvailable: true },
  { name: "Limca", price: 20, isAvailable: true },
  { name: "Sprite", price: 20, isAvailable: true },
  { name: "Sting", price: 20, isAvailable: true },
  { name: "Thums Up", price: 20, isAvailable: true },
  { name: "Water Bottle", price: 20, isAvailable: true },
  { name: "Blue chips", price: 25, isAvailable: true },
  { name: "Green Chilli Pasta", price: 25, isAvailable: true },
  { name: "Green chips", price: 25, isAvailable: true },
  { name: "Kulhad Chai", price: 25, isAvailable: true },
  { name: "Lacy stick", price: 25, isAvailable: true },
  { name: "Orange chips", price: 25, isAvailable: true },
  { name: "Chocho Shake", price: 30, isAvailable: true },
  { name: "Coke", price: 40, isAvailable: true },
  { name: "Fanta Can", price: 40, isAvailable: false },
  { name: "Limca Can", price: 40, isAvailable: false },
  { name: "Thums Up", price: 40, isAvailable: false },
  { name: "Chips", price: 47, isAvailable: true },
  { name: "Lays Chips", price: 48, isAvailable: true },
  { name: "Diet Coke", price: 50, isAvailable: true },
  { name: "Diet Coke", price: 50, isAvailable: false },
  { name: "Fanta", price: 50, isAvailable: true },
  { name: "Grilled Veg Sandwich", price: 50, isAvailable: false },
  { name: "Plain Maggi", price: 50, isAvailable: true },
  { name: "Sprite", price: 50, isAvailable: true },
  { name: "Sprite Can", price: 50, isAvailable: true },
  { name: "Thums Up", price: 50, isAvailable: true },
  { name: "Thums Up Can", price: 50, isAvailable: true },
  { name: "Curls", price: 60, isAvailable: true },
  { name: "Natkhat", price: 60, isAvailable: true },
  { name: "Brownie", price: 70, isAvailable: true },
  { name: "Butter Maggi", price: 70, isAvailable: true },
  { name: "Diet Coke Can", price: 70, isAvailable: true },
  { name: "Grilled Veg Cheese Sandwich", price: 70, isAvailable: false },
  { name: "Veg Club Sandwich", price: 70, isAvailable: true },
  { name: "Cheese Maggi", price: 80, isAvailable: true },
  { name: "Plain Fries", price: 80, isAvailable: true },
  { name: "Veg Burger", price: 80, isAvailable: true },
  { name: "Fanta", price: 85, isAvailable: true },
  { name: "Sprite", price: 85, isAvailable: true },
  { name: "Thums Up", price: 85, isAvailable: true },
  { name: "Veg Nugget", price: 90, isAvailable: true },
  { name: "Cheese Burger", price: 100, isAvailable: true },
];
