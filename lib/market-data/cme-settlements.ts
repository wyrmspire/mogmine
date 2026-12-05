import { offsetSessionDate } from "../session.ts";
import type { SettlementStore } from "./settlement-store.ts";

export interface CmeSettleRow { contract: string; settle: number }

function csvFields(line: string): string[] {
  const fields: string[] = []; let field = ""; let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') { if (quoted && line[i + 1] === '"') { field += '"'; i += 1; } else quoted = !quoted; }
    else if (char === "," && !quoted) { fields.push(field.trim()); field = ""; } else field += char;
  }
  fields.push(field.trim()); return fields;
}

function parseCsv(content: string): CmeSettleRow[] {
  const lines = content.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const headers = csvFields(lines[0]).map((header) => header.toLowerCase());
  const contractIndex = headers.findIndex((header) => /contract|symbol|instrument|sym/i.test(header));
  const settleIndex = headers.findIndex((header) => header === "settle" || (/settl/i.test(header) && /px|price/i.test(header)));
  if (contractIndex < 0 || settleIndex < 0) return [];
  return lines.slice(1).flatMap((line) => {
    const cells = csvFields(line); const contract = cells[contractIndex]?.trim(); const raw = cells[settleIndex]?.trim();
    const settle = Number(raw?.replace(/,/g, ""));
    return contract && raw && raw !== "---" && Number.isFinite(settle) && settle > 0 ? [{ contract, settle }] : [];
  });
}

function attrs(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(/([A-Za-z][\w:]*)\s*=\s*"([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

function parseXml(content: string): CmeSettleRow[] {
  // No XML dependency exists in this repo. Keep this deliberately conservative: an un-attributed price is skipped.
  const rows: CmeSettleRow[] = [];
  const instruments = [...content.matchAll(/<Instrmt\b([^>]*)>/gi)];
  instruments.forEach((match, index) => {
    const instrument = attrs(match[1]); const contract = instrument.Sym;
    const end = instruments[index + 1]?.index ?? content.length;
    const scope = content.slice(match.index! + match[0].length, end);
    const priceMatch = scope.match(/<Full\b[^>]*\bSettlPx\s*=\s*"([^"]+)"[^>]*>/i) ?? scope.match(/<MDEntry\b[^>]*\bTyp\s*=\s*"4"[^>]*\bPx\s*=\s*"([^"]+)"[^>]*>/i);
    const settle = Number(priceMatch?.[1]);
    if (contract && priceMatch && Number.isFinite(settle) && settle > 0) rows.push({ contract, settle });
  });
  return rows;
}

export function parseCmeSettlementFile(content: string): CmeSettleRow[] { return content.trimStart().startsWith("<") ? parseXml(content) : parseCsv(content); }

const MONTHS = ["H", "M", "U", "Z"] as const;
function thirdFriday(year: number, month: number): Date {
  const first = new Date(Date.UTC(year, month - 1, 1));
  return new Date(Date.UTC(year, month - 1, 1 + ((5 - first.getUTCDay() + 7) % 7) + 14));
}
export function leadMonthContract(product: "ES" | "NQ", tradeDate: string): string {
  const date = new Date(`${tradeDate}T00:00:00Z`); const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3);
  for (let i = 0; i < 8; i += 1) {
    const quarterIndex = quarter + i; const month = MONTHS[quarterIndex % 4]; const monthNumber = [3, 6, 9, 12][quarterIndex % 4];
    const candidateYear = year + Math.floor(quarterIndex / 4); const expiry = thirdFriday(candidateYear, monthNumber);
    if (expiry.getTime() - date.getTime() > 8 * 86_400_000) return `${product}${month}${String(candidateYear).slice(-1)}`;
  }
  return `${product}H${String(year + 2).slice(-1)}`;
}

export function pickLeadSettlement(rows: CmeSettleRow[], symbol: "MES" | "MNQ", tradeDate: string): { contract: string; settle: number } | null {
  const product = symbol === "MES" ? "ES" : "NQ"; const microLead = leadMonthContract(product, tradeDate).replace(product, symbol); const lead = leadMonthContract(product, tradeDate);
  return rows.find((row) => row.contract.toUpperCase() === microLead) ?? rows.find((row) => row.contract.toUpperCase() === lead) ?? null;
}

const chicagoFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

function chicagoMidnightUtc(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0);
  const parts = Object.fromEntries(chicagoFormat.formatToParts(new Date(utcGuess)).map((part) => [part.type, part.value]));
  const asIfUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
  return utcGuess - (asIfUtc - utcGuess);
}

/**
 * When a trade date's CME settlement can first be treated as known. CME publishes the day's
 * settlements in the afternoon Chicago time and the DataMine end-of-day file lands later still,
 * so availability is stamped as midnight Chicago at the END of the trade date — the first
 * instant the value is certainly public. (The previous stamp, 06:00 UTC on the trade date, was
 * midnight Chicago at the START of the trade date: hours before the settlement exists.)
 */
export function cmeSettlementPublishedAt(tradeDate: string): string {
  return new Date(chicagoMidnightUtc(offsetSessionDate(tradeDate, 1))).toISOString();
}

export async function ingestCmeSettlementFile(store: SettlementStore, content: string, tradeDate: string) {
  const written: Array<{ symbol: "MES=F" | "MNQ=F"; contract: string; settle: number }> = [];
  for (const symbol of ["MES", "MNQ"] as const) {
    const picked = pickLeadSettlement(parseCmeSettlementFile(content), symbol, tradeDate); if (!picked) continue;
    await store.putSettlement({ symbol: `${symbol}=F`, sessionDate: tradeDate, contract: picked.contract, settle: picked.settle, source: "cme", statedBy: null, publishedAt: cmeSettlementPublishedAt(tradeDate) });
    written.push({ symbol: `${symbol}=F`, ...picked });
  }
  return written;
}
