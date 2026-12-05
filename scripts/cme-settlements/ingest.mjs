import { readFile } from "node:fs/promises";

const [file, tradeDate] = process.argv.slice(2);
if (!file || !tradeDate) {
  console.error("usage: node scripts/cme-settlements/ingest.mjs <file> <tradeDate>");
  process.exit(1);
}
// The production TypeScript parser/store are intentionally not bundled into this thin Node wrapper yet.
// A DataMine entitlement and the applied migration are still required before a live CLI can write safely.
console.error("CME ingestion is not enabled: provide a DataMine entitlement and apply the settlement migration first.");
await readFile(file);
process.exit(1);
