// MM-W12 K: POST /api/v1/strategy-lab/skills/run (read scope; a computation, nothing is written). Runs approved registry
// skills at a point in time on MES, or against a closed journal trade's entry (trade_id, read through the command layer).
// The computation is lib/strategy-lab/execute.ts; this file loads the bars and shapes the envelope.
import { canonicalSymbol, sanitizeStopMoves } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { tradeTarget } from "../chart-svg/trade.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { equityIndexSessionBounds, sessionDate } from "../session.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { labRSize } from "../strategy-lab/r.ts";
import { resolveRSize } from "../r-size.ts";
import { executeSkills } from "../strategy-lab/execute.ts";
import type { TradeEvidence } from "../strategy-lab/execute.ts";
import { getSkill } from "../strategy-lab/registry.ts";
import type { SourceBar } from "../strategy-lab/types.ts";
import { agentError, agentOk, isIsoTimestamp, statusFor } from "./http.ts";
import type { AgentErrorCode } from "./http.ts";
import { defaultCandleLoader, loadAgentCandles, mergeProviderNames } from "./candles.ts";
import { loadSessionTradeContext } from "./session-trades.ts";
import { gate, recentSessions, respond, CONTEXT_SESSIONS } from "./strategy-lab.ts";
import type { StrategyLabRequestOptions } from "./strategy-lab.ts";

const MINUTE_MS = 60_000;
const BODY_LIMIT_CHARS = 8192;
const MAX_SKILLS = 30;
const SHAPE = "Body must be { symbol: \"MES\", timeframe?: \"1m\", at, skills: [\"id@major\"], params? } or { trade_id, skills, params? }, each with optional practice_session_id.";
export const SKILLS_RUN_NOTICE = "Every value is computed by MogMine's code from 1m bars that had closed by the stated cutoff. Quote it as given; do not recompute or estimate it.";

type Parsed =
  | { ok: true; mode: "point"; atMs: number; passId?: string; skills: string[]; params?: Record<string, Record<string, unknown>> }
  | { ok: true; mode: "trade"; tradeId: string; passId?: string; skills: string[]; params?: Record<string, Record<string, unknown>> }
  | { ok: false; message: string };

export function parseSkillsRunBody(body: unknown, nowMs: number): Parsed {
  const fail = (message: string): Parsed => ({ ok: false, message });
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(SHAPE);
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.skills) || raw.skills.length === 0 || raw.skills.length > MAX_SKILLS || !raw.skills.every((s) => typeof s === "string")) {
    return fail(`skills must be a list of 1 to ${MAX_SKILLS} "id@major" strings.`);
  }
  let params: Record<string, Record<string, unknown>> | undefined;
  if (raw.params !== undefined) {
    const p = raw.params;
    if (!p || typeof p !== "object" || Array.isArray(p) || !Object.values(p).every((v) => v && typeof v === "object" && !Array.isArray(v))) {
      return fail("params must be an object keyed by skill ref, each value an object of that skill's parameters.");
    }
    params = p as Record<string, Record<string, unknown>>;
  }
  const skills = raw.skills as string[];
  let passId: string | undefined;
  if (raw.practice_session_id !== undefined) {
    if (typeof raw.practice_session_id !== "string" || raw.practice_session_id.trim() === "") return fail("practice_session_id must be a non-empty string.");
    passId = raw.practice_session_id.trim();
  }
  if (raw.trade_id !== undefined) {
    if (typeof raw.trade_id !== "string" || raw.trade_id === "") return fail("trade_id must be a non-empty string.");
    if (raw.at !== undefined || raw.symbol !== undefined) return fail("Send trade_id alone: the trade supplies the symbol and the entry time.");
    return { ok: true, mode: "trade", tradeId: raw.trade_id, passId, skills, params };
  }
  if (canonicalSymbol(typeof raw.symbol === "string" ? raw.symbol : "") !== "MES") return fail("symbol must be MES (the Strategy Lab's MVP symbol).");
  if (raw.timeframe !== undefined && raw.timeframe !== "1m") return fail("timeframe must be 1m.");
  if (typeof raw.at !== "string" || !isIsoTimestamp(raw.at)) return fail("at must be an ISO-8601 time with a zone, for example 2026-11-25T13:12:00Z.");
  const atMs = Date.parse(raw.at);
  if (atMs > nowMs) return fail("at must not be in the future.");
  return { ok: true, mode: "point", atMs, passId, skills, params };
}

function evidenceOf(trade: TradeRecord): TradeEvidence | string {
  if (canonicalSymbol(trade.symbol) !== "MES") return "Only MES trades can be evaluated by Strategy Lab skills.";
  if (trade.status !== "closed" || trade.exit_time === null) return "The trade is still open. Skills run on a closed trade only.";
  const entryMs = Date.parse(trade.entry_time);
  const exitMs = Date.parse(trade.exit_time);
  if (!Number.isFinite(entryMs) || !Number.isFinite(exitMs) || exitMs < entryMs) return "The trade's entry and exit times are not usable.";
  return {
    entryMs, exitMs, side: trade.direction === "LONG" ? "long" : "short",
    stop: trade.initial_stop_price ?? trade.stop_loss_price ?? null, target: tradeTarget(trade),
    stopMoves: sanitizeStopMoves(trade.stop_moves ?? []).map((move) => ({ atMs: Date.parse(move.time), price: move.price })),
    entryPrice: Number.isFinite(trade.entry_price) ? trade.entry_price : null,
  };
}

type BarLoad = { ok: true; bars: SourceBar[]; providers: string[] } | { ok: false; code: AgentErrorCode; message: string; retryAfterSec?: number };

/** `capMs` is the practice cursor: no bar that closes after it is requested or kept. */
async function loadBars(endMs: number, nowMs: number, capMs: number | null, loader: ReturnType<typeof defaultCandleLoader>, limitKey: string): Promise<BarLoad> {
  const bars: SourceBar[] = [];
  const providers: string[] = [];
  for (const day of recentSessions(sessionDate(endMs), CONTEXT_SESSIONS)) {
    const bounds = equityIndexSessionBounds(day);
    const to = capMs === null ? bounds.close : Math.min(bounds.close, capMs);
    if (to <= bounds.open) continue;
    const load = await loadAgentCandles(loader, { symbol: "MES", timeframe: "1m", from: bounds.open, to }, limitKey);
    if (!load.ok) return { ok: false, code: load.code, message: load.message, ...(load.retryAfterSec ? { retryAfterSec: load.retryAfterSec } : {}) };
    providers.push(load.value.provider);
    for (const bar of load.value.bars) {
      if (bar.time + MINUTE_MS <= nowMs && (capMs === null || bar.time + MINUTE_MS <= capMs)) bars.push({ time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
    }
  }
  return { ok: true, bars, providers };
}

/** POST /api/v1/strategy-lab/skills/run. */
export async function handleSkillsRunRequest(req: Request, options: StrategyLabRequestOptions = {}): Promise<Response> {
  try {
    const opened = await gate(req, "POST", options);
    if (!opened.ok) return opened.response;
    const { ctx, audit } = opened.gate;
    const nowMs = (options.now ?? (() => Date.now()))();
    const invalid = async (message: string) => { await audit(422, "invalid"); return respond(agentError("invalid", message)); };

    const text = await req.text();
    if (text.length > BODY_LIMIT_CHARS) return invalid("The body is too large.");
    let body: unknown;
    try { body = JSON.parse(text); } catch { return invalid(SHAPE); }
    const parsed = parseSkillsRunBody(body, nowMs);
    if (!parsed.ok) return invalid(parsed.message);

    const commands: JournalCommands = options.commands ?? createJournalCommands(
      createSupabaseAdapter({ client: ctx.db, candles: createMemoryCandleStore() }).repositories,
      ctx.userId,
    );
    let atMs: number;
    let trade: TradeEvidence | undefined;
    let tradeRecord: TradeRecord | null = null;
    if (parsed.mode === "trade") {
      const read = await commands.read("trades", parsed.tradeId);
      if (!read.ok) { await audit(statusFor(read.error.code), read.error.code); return respond(agentError(read.error.code, read.error.message)); }
      const evidence = evidenceOf(read.value.record);
      if (typeof evidence === "string") return invalid(evidence);
      trade = evidence;
      atMs = evidence.entryMs;
      tradeRecord = read.value.record;
    } else {
      atMs = parsed.atMs;
    }
    // Practice cursor: a pass is a replay, so nothing after its cursor may be loaded or used. The pass comes from the
    // request or from the trade's own link; the two must agree.
    const linked = (tradeRecord as (TradeRecord & { practice_session_id?: string | null }) | null)?.practice_session_id ?? null;
    if (parsed.passId && linked && parsed.passId !== linked) return invalid("practice_session_id does not match the pass this trade belongs to.");
    const passId = parsed.passId ?? linked;
    let cursorMs: number | null = null;
    if (passId) {
      const pass = await commands.read("practice_sessions", passId);
      if (!pass.ok) {
        if (pass.error.code === "not_found") return invalid("Unknown practice_session_id.");
        await audit(statusFor(pass.error.code), pass.error.code); return respond(agentError(pass.error.code, pass.error.message));
      }
      if (tradeRecord && pass.value.record.account_id !== tradeRecord.account_id) return invalid("The trade is not on this pass's account.");
      cursorMs = Date.parse(pass.value.record.cursor_time);
      if (!Number.isFinite(cursorMs)) return invalid("The pass has no usable replay cursor.");
      if (atMs > cursorMs) return invalid(`at (${new Date(atMs).toISOString()}) is after the pass's replay cursor (${pass.value.record.cursor_time}). Nothing after the cursor may be evaluated.`);
    }
    if (trade) {
      for (const ref of parsed.skills) {
        if (getSkill(ref)?.meta.id !== "bracketOutcome") continue;
        const givenTarget = parsed.params?.[ref]?.target;
        if (givenTarget === undefined && trade.target === null) {
          return invalid(`${ref} requires a target price, but this trade has no target (no planned_target_price, target_price, or partial target). Pass params["${ref}"].target or set a target on the trade.`);
        }
        if (typeof givenTarget === "number" && !(givenTarget > 0)) {
          return invalid(`${ref}: target must be a positive price.`);
        }
      }
    }
    // Measures need bars up to the exit; everything else stops at the decision time.
    const needsExit = trade !== undefined && parsed.skills.some((ref) => getSkill(ref)?.meta.knownAt === "after-entry");
    const endMs = needsExit && trade ? trade.exitMs : atMs;
    if (cursorMs !== null && endMs > cursorMs) return invalid("This trade's exit is after the pass's replay cursor, so after-entry measures would read bars beyond it. Run feature skills only, or advance the pass.");
    const loaded = await loadBars(endMs, nowMs, cursorMs, options.loader ?? defaultCandleLoader(), ctx.tokenId);
    if (!loaded.ok) {
      await audit(statusFor(loaded.code), loaded.code);
      return respond(agentError(loaded.code, loaded.message, loaded.retryAfterSec ? { "Retry-After": String(loaded.retryAfterSec) } : {}));
    }

    // R basis: a trade's frozen r_size_cents wins; only when it has none do the account / preferences apply.
    let rSizeUsd = labRSize(null).usd;
    let rBasis: "trade" | "preferences" = "preferences";
    if (tradeRecord) {
      const frozen = resolveRSize(tradeRecord, []);
      if (frozen.source === "trade") { rSizeUsd = frozen.cents / 100; rBasis = "trade"; }
      else {
        const accounts = await commands.list("accounts", { includeArchived: true, includeSamples: false });
        const stored = await commands.readSingleton("prefs");
        if (accounts.ok && stored.ok) {
          rSizeUsd = labRSize(tradeRecord.account_id, accounts.value.map((a) => ({ id: a.id, r_size_cents: a.r_size_cents })), sanitizePrefs(stored.value?.record ?? null)).usd;
        }
      }
    }
    // Real journal trades are read only for a point-in-time eodReview; in trade_id mode the skill says it needs `at`.
    let sessionTrades;
    if (parsed.mode === "point" && parsed.skills.some((ref) => getSkill(ref)?.meta.id === "eodReview")) {
      const loadedTrades = await loadSessionTradeContext({ commands, userId: ctx.userId, atMs, practiceSessionId: passId ?? null });
      if (!loadedTrades.ok) {
        if (loadedTrades.code === "invalid") return invalid(loadedTrades.message);
        await audit(statusFor(loadedTrades.code), loadedTrades.code);
        return respond(agentError(loadedTrades.code, loadedTrades.message));
      }
      sessionTrades = loadedTrades.value;
    }
    const done = executeSkills({ skillRefs: parsed.skills, params: parsed.params, bars: loaded.bars, at: new Date(atMs).toISOString(), trade, rSizeUsd, sessionTrades });
    if (!done.ok) return invalid(done.errors.map((e) => e.message).join(" "));
    await audit(200, "ok");
    return respond(agentOk({
      symbol: "MES", timeframe: "1m", at: done.at,
      ...(parsed.mode === "trade" ? { trade_id: parsed.tradeId } : {}),
      ...(passId ? { practice_session_id: passId, replay_cursor: new Date(cursorMs as number).toISOString() } : {}),
      r_basis: rBasis, r_size_usd: rSizeUsd,
      ...(tradeRecord ? { trade_frozen: { r_size_cents: tradeRecord.r_size_cents ?? null, risk_cents: tradeRecord.risk_cents ?? null, initial_stop_price: tradeRecord.initial_stop_price ?? null, stated_risk_r: tradeRecord.stated_risk_r ?? null } } : {}),
      results: done.results,
      // Provenance names the providers that actually supplied the loaded bars (merged across the
      // per-session loads), never merely the configured loader's name. The loader name remains only
      // as the no-load fallback, mirroring loadAgentCandles' own future-window convention.
      provenance: { provider: loaded.providers.length > 0 ? mergeProviderNames(loaded.providers) : (options.loader ?? defaultCandleLoader()).provider.name, as_of: new Date(nowMs).toISOString(), notice: SKILLS_RUN_NOTICE },
    }));
  } catch {
    return respond(agentError("unknown", "Something went wrong. Try again."));
  }
}
