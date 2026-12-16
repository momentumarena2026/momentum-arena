/**
 * Turn the committed register photographs into taught samples.
 *
 * The reader learns by storing a descriptor of a cell against what the
 * admin said that cell was. Until somebody confirms a page it knows
 * nothing, which is a cold start the shop has to type its way out of —
 * roughly seven pages before the screen starts filling itself in.
 *
 * This skips that. The pages under tests/fixtures/cafe-register are
 * real, their transcripts are read by eye, and the descriptors come out
 * of the SAME reader the live screen uses, so what is seeded is
 * indistinguishable from what an admin confirming those pages would
 * have produced.
 *
 * It writes NOTHING to a database. It emits JSON that
 * scripts/seed-cafe-register-samples.ts inserts, which keeps the half
 * needing sharp and the half needing a connection apart — and keeps
 * photographs out of the seed path entirely.
 *
 *   npx tsx scripts/build-cafe-register-samples.ts
 *   npx tsx scripts/build-cafe-register-samples.ts --check   # CI: no write
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readRegisterPage } from "../lib/cafe-register/read";
import { serializeSignature } from "../lib/cafe-register/signature";
import { resolveShorthand, type MenuRow } from "../lib/cafe-register/shorthand";
import { MENU_SNAPSHOT } from "./data/cafe-menu-snapshot";

const FIXTURES = fileURLToPath(new URL("../tests/fixtures/cafe-register/", import.meta.url));
const OUT = fileURLToPath(new URL("../prisma/seed-data/cafe-register-samples.json", import.meta.url));

type TranscriptRow = { written?: string; qty?: number; total?: number; skip?: string };
type Transcripts = {
  pages: Record<string, { date: string; note: string; rows: TranscriptRow[] }>;
};

/**
 * A sample as it will be inserted.
 *
 * The ITEM label is the menu item's NAME AND PRICE, never its id.
 * `CafeItem` ids are per-environment cuids, so an id baked in here
 * would resolve to nothing on production and — worse — could resolve to
 * a DIFFERENT item that happens to hold that id. The seeder looks the
 * row up by name and price against the database it is actually
 * writing to.
 */
type Sample = {
  kind: "ITEM" | "PRICE" | "QTY";
  /** For PRICE and QTY: the number as written. For ITEM: unused. */
  label?: string;
  /** For ITEM only. */
  itemName?: string;
  itemPrice?: number;
  version: number;
  signature: string;
  source: string;
};

async function main() {
  const check = process.argv.includes("--check");
  const transcripts = JSON.parse(
    readFileSync(path.join(FIXTURES, "transcripts.json"), "utf8"),
  ) as Transcripts;

  // Available rows only. The staff sell what is on sale, and the
  // retired rows are exactly what makes the menu ambiguous: dropping
  // them is what leaves one "Diet Coke" at 50 instead of two, and
  // Thums Up at three prices instead of four.
  const menu: MenuRow[] = MENU_SNAPSHOT.filter((m) => m.isAvailable).map((m, i) => ({
    id: `snapshot-${i}`,
    name: m.name,
    price: m.price,
  }));
  const samples: Sample[] = [];
  const problems: string[] = [];
  let taughtRows = 0;
  let skipped = 0;

  for (const [file, page] of Object.entries(transcripts.pages)) {
    const bytes = readFileSync(path.join(FIXTURES, file));
    const dataUrl = `data:image/jpeg;base64,${bytes.toString("base64")}`;
    // No samples passed in: this must read the page exactly as the live
    // screen does on a cold start, or the descriptors would be taken
    // from cells chosen with knowledge the first reader did not have.
    const read = await readRegisterPage(dataUrl, {
      menu: menu.map((m) => ({ id: m.id, name: m.name, price: m.price })),
      itemSamples: [],
      priceSamples: [],
      qtySamples: [],
    });

    if (read.rows.length !== page.rows.length) {
      problems.push(
        `${file}: the reader segments ${read.rows.length} rows but the transcript has ` +
          `${page.rows.length}. The transcript is index-aligned, so every label below ` +
          `it would be attached to the wrong handwriting. Re-check the page.`,
      );
      continue;
    }

    read.rows.forEach((row, i) => {
      const truth = page.rows[i];
      if (truth.skip) {
        skipped++;
        return;
      }
      if (!truth.written || truth.qty == null || truth.total == null) {
        problems.push(`${file} row ${i}: incomplete transcript entry`);
        return;
      }

      const where = `${file} row ${i}`;
      // Convention 1: the price column is the LINE TOTAL.
      const unitPrice = truth.total / truth.qty;
      const resolved = resolveShorthand(truth.written, unitPrice, menu);
      if (!resolved.ok) {
        problems.push(`${where}: ${resolved.reason}`);
        return;
      }

      if (row.itemSignature) {
        samples.push({
          kind: "ITEM",
          itemName: resolved.item.name,
          itemPrice: resolved.item.price,
          version: row.itemSignature.version,
          signature: serializeSignature(row.itemSignature),
          source: where,
        });
      }
      if (row.priceSignature) {
        samples.push({
          kind: "PRICE",
          label: String(truth.total),
          version: row.priceSignature.version,
          signature: serializeSignature(row.priceSignature),
          source: where,
        });
      }
      if (row.qtySignature) {
        samples.push({
          kind: "QTY",
          label: String(truth.qty),
          version: row.qtySignature.version,
          signature: serializeSignature(row.qtySignature),
          source: where,
        });
      }
      taughtRows++;
    });
  }

  const byKind = (k: string) => samples.filter((s) => s.kind === k).length;
  console.log(
    `${taughtRows} rows taught (${skipped} deliberately skipped) -> ` +
      `${byKind("ITEM")} ITEM, ${byKind("PRICE")} PRICE, ${byKind("QTY")} QTY`,
  );
  const items = new Map<string, number>();
  for (const s of samples)
    if (s.kind === "ITEM") items.set(s.itemName!, (items.get(s.itemName!) ?? 0) + 1);
  console.log(
    "items: " +
      [...items.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}x${c}`).join(", "),
  );

  if (problems.length) {
    console.error(`\n${problems.length} problem(s):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
    return;
  }

  const payload = JSON.stringify({ generatedFrom: "tests/fixtures/cafe-register", samples }, null, 2);
  if (check) {
    const existing = readFileSync(OUT, "utf8");
    if (existing.trim() !== payload.trim()) {
      console.error(
        "\nprisma/seed-data/cafe-register-samples.json is stale. " +
          "Re-run: npx tsx scripts/build-cafe-register-samples.ts",
      );
      process.exitCode = 1;
    } else {
      console.log("\nseed file is up to date");
    }
    return;
  }
  writeFileSync(OUT, payload + "\n");
  console.log(`\nwrote ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
