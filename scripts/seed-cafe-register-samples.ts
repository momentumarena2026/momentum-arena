/**
 * Teach the register reader from the committed pages.
 *
 * The reader starts knowing nothing: it learns only when an admin
 * confirms a page, so until somebody does, every row arrives blank and
 * the shop types its way through roughly seven pages before the screen
 * begins filling itself in. This inserts the samples that those first
 * pages would have produced, built by
 * `scripts/build-cafe-register-samples.ts` from real photographs with
 * transcripts read by eye.
 *
 *   npx tsx --env-file=.env scripts/seed-cafe-register-samples.ts
 *   npx tsx --env-file=.env scripts/seed-cafe-register-samples.ts --apply
 *
 * Dry run by default.
 *
 * IDEMPOTENT. A sample is identified by (kind, label, signature), so
 * re-running inserts nothing. That matters more than it looks: the
 * matcher is a nearest-neighbour vote, so duplicate rows do not merely
 * waste space, they let one page out-vote the shop's whole history.
 *
 * ITEM samples are stored against a `CafeItem` id, and those ids are
 * per-environment cuids. The seed file therefore carries each item's
 * NAME AND PRICE and this script resolves it against the database it
 * is actually writing to. If the menu has moved on, it says so and
 * writes nothing rather than attaching handwriting to whichever row now
 * holds that name.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

type Sample = {
  kind: "ITEM" | "PRICE" | "QTY";
  label?: string;
  itemName?: string;
  itemPrice?: number;
  version: number;
  signature: string;
  source: string;
};

const SEED = fileURLToPath(new URL("../prisma/seed-data/cafe-register-samples.json", import.meta.url));

async function main() {
  const apply = process.argv.includes("--apply");
  const { samples } = JSON.parse(readFileSync(SEED, "utf8")) as { samples: Sample[] };
  console.log(`${samples.length} samples in the seed file\n`);

  const menu = await db.cafeItem.findMany({
    select: { id: true, name: true, price: true, isAvailable: true },
  });

  // Resolve every ITEM label BEFORE writing anything. A partial seed is
  // worse than none: the reader would be taught some of a page and left
  // to guess the rest, with no sign that is what happened.
  const resolved = new Map<string, string>();
  const problems: string[] = [];
  for (const s of samples) {
    if (s.kind !== "ITEM") continue;
    const key = `${s.itemName}|${s.itemPrice}`;
    if (resolved.has(key)) continue;
    const hits = menu.filter(
      (m) =>
        m.name.toLowerCase() === (s.itemName ?? "").toLowerCase() &&
        Math.abs(m.price - (s.itemPrice ?? -1)) < 0.01,
    );
    const live = hits.filter((m) => m.isAvailable);
    const pick = live.length === 1 ? live[0] : hits.length === 1 ? hits[0] : null;
    if (!pick) {
      problems.push(
        hits.length === 0
          ? `no CafeItem called "${s.itemName}" at ₹${s.itemPrice} (${s.source})`
          : `${hits.length} rows called "${s.itemName}" at ₹${s.itemPrice}, ${live.length} of them available (${s.source})`,
      );
      continue;
    }
    resolved.set(key, pick.id);
  }
  if (problems.length) {
    console.error(`Cannot resolve ${problems.length} item(s) against this menu:`);
    for (const p of [...new Set(problems)]) console.error(`  - ${p}`);
    console.error("\nNothing written.");
    process.exitCode = 1;
    return;
  }

  const existing = await db.cafeCellSample.findMany({ select: { kind: true, label: true, signature: true } });
  const seen = new Set(existing.map((e) => `${e.kind}|${e.label}|${e.signature}`));
  console.log(`${existing.length} samples already in this database\n`);

  const toInsert = samples
    .map((s) => ({
      kind: s.kind,
      label: s.kind === "ITEM" ? resolved.get(`${s.itemName}|${s.itemPrice}`)! : s.label!,
      version: s.version,
      signature: s.signature,
      createdBy: "seed:cafe-register-pages",
    }))
    .filter((r) => !seen.has(`${r.kind}|${r.label}|${r.signature}`));

  const byKind = (k: string) => toInsert.filter((r) => r.kind === k).length;
  console.log(
    `${toInsert.length} to insert ` +
      `(${byKind("ITEM")} ITEM, ${byKind("PRICE")} PRICE, ${byKind("QTY")} QTY); ` +
      `${samples.length - toInsert.length} already present`,
  );

  if (!apply) {
    console.log("\nDry run. Re-run with --apply to write.");
    return;
  }
  if (toInsert.length === 0) {
    console.log("\nNothing to do.");
    return;
  }
  const result = await db.cafeCellSample.createMany({ data: toInsert });
  console.log(`\nInserted ${result.count}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
