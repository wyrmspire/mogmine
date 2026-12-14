// Reveal-from-card, route side (docs/44): parse what the docs/43 seal RPC
// (mogmine_scenario_reveal) hands back once a durable response revision
// exists. Pure and client-safe, same fail-closed rule as blind-card.ts:
// a reveal for a different decision, a malformed aftermath bar, or a bar
// starting before the decision all refuse (null) rather than rendering a
// guess. The caller still verifies the SHA pin over the raw reveal object
// (canonical.ts) before showing anything; this module only shapes it.
import { aggregate } from "./drill.ts";
import type { Candle } from "../trades.ts";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPrice = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v : null;

/** The machine replay inside the seal, when the export carried one.
 *  Fields are null when absent — never invented, never defaulted. */
export interface RevealReplay {
  outcome: string | null;
  filled: boolean | null;
  entryPrice: number | null;
  exitPrice: number | null;
  netPoints: number | null;
  netR: number | null;
  holdBars: number | null;
  note: string | null;
}

export interface RevealView {
  /** First response revision — the answer that opened the gate. */
  responseRevision: number;
  revealSha256: string;
  /** Raw sealed object, for the caller's pin check only. */
  reveal: Record<string, unknown>;
  outcome: string | null;
  explanation: string | null;
  /** Aftermath aggregated to the drill's 5m, decision bar first. */
  aftermath5: Candle[];
  replay: RevealReplay | null;
}

/**
 * Parse the RPC's one-row reply for this card, or null when anything is
 * malformed. Aftermath bars must be 1m or 5m, one timeframe, sorted, and
 * start at or after the decision — a bar reaching back before it would
 * blur what was knowable when the answer was given.
 */
export function parseRevealReceipt(
  data: unknown, decisionId: string, decisionAt: number,
): RevealView | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row) || !isRecord(row.reveal)) return null;
  if (!Number.isInteger(row.response_revision) || (row.response_revision as number) < 1) return null;
  if (typeof row.reveal_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.reveal_sha256)) return null;
  const reveal = row.reveal;
  if (!decisionId || reveal.decision_id !== decisionId) return null;
  if (!isPrice(decisionAt) || !Array.isArray(reveal.aftermath_bars)) return null;

  const base: Candle[] = [];
  let timeframe: number | null = null;
  for (const raw of reveal.aftermath_bars) {
    if (!isRecord(raw)) return null;
    const { epoch_ms, timeframe_minutes, open, high, low, close, volume } = raw;
    if (!isPrice(epoch_ms) || (timeframe_minutes !== 1 && timeframe_minutes !== 5)
      || !isPrice(open) || !isPrice(high) || !isPrice(low) || !isPrice(close)
      || typeof volume !== "number" || !Number.isFinite(volume) || volume < 0) return null;
    if (high < Math.max(open, close) || low > Math.min(open, close)) return null;
    if (timeframe === null) timeframe = timeframe_minutes;
    else if (timeframe_minutes !== timeframe) return null;
    if (epoch_ms < decisionAt) return null; // reaches back before the decision
    if (base.length && epoch_ms <= base[base.length - 1].time) return null; // unsorted/duplicate
    base.push({ time: epoch_ms, open, high, low, close, volume });
  }

  let replay: RevealReplay | null = null;
  if (reveal.replay_result !== undefined && reveal.replay_result !== null) {
    if (!isRecord(reveal.replay_result)) return null;
    const r = reveal.replay_result;
    replay = {
      outcome: str(r.outcome),
      filled: typeof r.filled === "boolean" ? r.filled : null,
      entryPrice: num(r.entry_price),
      exitPrice: num(r.exit_price),
      netPoints: num(r.net_points),
      netR: num(r.net_r),
      holdBars: num(r.hold_bars),
      note: str(r.note),
    };
  }

  return {
    responseRevision: row.response_revision as number,
    revealSha256: row.reveal_sha256,
    reveal,
    outcome: str(reveal.outcome),
    explanation: str(reveal.explanation),
    aftermath5: aggregate(base, 5),
    replay,
  };
}

/** Plain-words mapping for seal RPC errors; unknown stays honest. */
export function revealErrorMessage(error: { code?: string; message?: string } | null): string {
  if (!error) return "The reveal couldn't be opened.";
  // The gate itself: answer first, always (docs/39 invariant 1).
  if (error.message?.includes("answer_required")) {
    return "The seal stays shut until your answer is on record — save your call first, then reveal.";
  }
  if (error.message?.includes("reveal not found")) {
    return "No sealed outcome was stored with this card, so there's nothing to reveal.";
  }
  if (error.code === "42501") return "That card isn't yours to reveal in this session.";
  // Migration not applied yet (function/table missing): say so, don't guess.
  if (error.code === "PGRST202" || error.code === "42883" || error.code === "42P01" || error.code === "PGRST205") {
    return "Scenario storage isn't live yet — the prepared migration hasn't been applied, so the seal can't open here yet.";
  }
  return "The reveal couldn't be opened from this session.";
}
