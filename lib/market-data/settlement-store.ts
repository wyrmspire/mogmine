// Server only. The service-role key never leaves this module's server-side callers.
import { createClient } from "@supabase/supabase-js";

export type SettlementRowSource = "cme" | "trader_stated" | "yahoo_1d";
export interface StoredSettlement {
  symbol: "MES=F" | "MNQ=F";
  sessionDate: string;
  contract: string | null;
  settle: number;
  source: SettlementRowSource;
  statedBy: string | null;
  publishedAt: string | null;
}

interface SettlementQuery {
  select(columns: string): SettlementQuery;
  eq(column: string, value: string): SettlementQuery;
  order(column: string, options: { ascending: boolean }): SettlementQuery;
  then<TResult>(onfulfilled?: (value: { data: unknown[] | null; error: { code?: string; message?: string } | null }) => TResult): PromiseLike<TResult>;
}
interface SettlementClient { from(table: string): SettlementQuery & { upsert(row: Record<string, unknown>, options: { onConflict: string }): PromiseLike<{ error: { code?: string; message?: string } | null }> } }

const TABLE = "mogmine_market_settlements";
const missing = (error: { code?: string; message?: string } | null) => {
  const message = error?.message ?? "";
  return error?.code === "PGRST205" || error?.code === "42P01" || message.includes(TABLE);
};
const fromRow = (row: Record<string, unknown>): StoredSettlement => ({
  symbol: row.symbol as StoredSettlement["symbol"], sessionDate: String(row.session_date),
  contract: row.contract == null ? null : String(row.contract), settle: Number(row.settle),
  source: row.source as SettlementRowSource, statedBy: row.stated_by == null ? null : String(row.stated_by),
  publishedAt: row.published_at == null ? null : String(row.published_at),
});

export function createSettlementStore(client?: SettlementClient): SettlementStore | null {
  const db = client ?? (() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) as unknown as SettlementClient : null;
  })();
  if (!db) return null;
  return {
    async getSettlements(symbol, sessionDate) {
      const result = await db.from(TABLE).select("symbol,session_date,contract,settle,source,stated_by,published_at").eq("symbol", symbol).eq("session_date", sessionDate).order("source", { ascending: true });
      if (result.error) { if (missing(result.error)) return []; throw new Error(result.error.message ?? "Settlement read failed"); }
      return (result.data ?? []).map((row) => fromRow(row as Record<string, unknown>));
    },
    async putSettlement(row) {
      const result = await db.from(TABLE).upsert({ symbol: row.symbol, session_date: row.sessionDate, contract: row.contract, settle: row.settle, source: row.source, stated_by: row.statedBy, published_at: row.publishedAt }, { onConflict: "symbol,session_date,source" });
      if (result.error) {
        if (missing(result.error)) throw new Error("settlement storage is not enabled (migration pending)");
        throw new Error(result.error.message ?? "Settlement write failed");
      }
    },
  };
}

export interface SettlementStore {
  getSettlements(symbol: "MES=F" | "MNQ=F", sessionDate: string): Promise<StoredSettlement[]>;
  putSettlement(row: StoredSettlement): Promise<void>;
}
