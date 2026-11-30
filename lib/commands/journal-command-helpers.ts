// Validation, normalization, and derived-field helpers for journal commands (docs/26 §6).
// Pure functions only: no React, no DOM, no store modules, and no money rounding (Guardrail 4).
import type { CollectionRecordTypes, RecordTypeKey } from "../persistence/contract.ts";
import { contractFor } from "../persistence/registry.ts";
import { isStopMove, normalizeTrade, toTicks, validateTradeInput } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { validateFutureTimes } from "../entry-form.ts";
import { ACCOUNT_LIFECYCLES, ACCOUNT_PURPOSES, SIMULATED_RULES_KINDS, isAccountMode, sanitizeAccounts, sanitizeBalanceChecks } from "../accounts.ts";
import type { BalanceCheck, TradingAccount } from "../accounts.ts";
import { isValidRSizeCents, isValidStatedRiskR, resolveRSize, riskCents } from "../r-size.ts";
import { stopMoveError } from "../stop-facts.ts";
import { validateTradePartials } from "../partials-record.ts";
import { sanitizePlannedLevel, sanitizePlanningSession, sanitizePlanRevision } from "../plans-sanitize.ts";
import { sanitizeCall } from "../calls-sanitize.ts";
import { sanitizeChallenge } from "../challenge-sanitize.ts";
import type { ChallengeDefinition } from "../challenges.ts";
import { DAILY_REVIEW_LIMITS } from "../daily-review.ts";
import type { DailyReview } from "../daily-review.ts";
import { isValidSessionDate, sanitizeDailyReview, sanitizeReviewPoint } from "../daily-review-sanitize.ts";

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
export type Parser<T> = (raw: unknown) => Parsed<T>;

export const bad = (message: string) => ({ ok: false as const, message });
export const good = <T>(value: T) => ({ ok: true as const, value });

/** One object through a sanitizer that returns null for a bad record. */
export const one = <T>(sanitize: (raw: unknown) => T | null, message: string): Parser<T> => (raw) => {
  const value = sanitize(raw);
  return value ? good(value) : bad(message);
};

/** A list sanitizer, given a single record: a record it drops is invalid. */
export const oneOfList = <T>(sanitize: (raw: unknown) => T[], message: string): Parser<T> => (raw) => {
  const [value] = sanitize([raw]);
  return value ? good(value) : bad(message);
};

export const isObject = (raw: unknown): raw is Record<string, unknown> => !!raw && typeof raw === "object" && !Array.isArray(raw);

export function derivedFieldIn(key: RecordTypeKey, raw: unknown): string | null {
  if (!isObject(raw)) return null;
  return contractFor(key).derivedNeverStored.find((field) => Object.hasOwn(raw, field)) ?? null;
}

/** Old rows may contain a now-derived field. Never carry it into a new whole-record write. */
export function withoutDerived<T>(key: RecordTypeKey, record: T): T {
  if (!isObject(record)) return record;
  const clean = { ...record };
  for (const field of contractFor(key).derivedNeverStored) delete clean[field];
  return clean as T;
}

export function parseTrade(raw: unknown, nowMs = Date.now()): Parsed<TradeRecord> {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id.trim()) return bad("A trade needs an id.");
  if (raw.direction !== "LONG" && raw.direction !== "SHORT") return bad("A trade direction is LONG or SHORT.");
  // The sanitizer drops a bad stop move silently. Here a bad one rejects the whole trade, so nothing is lost unnoticed.
  if (raw.stop_moves !== undefined && (!Array.isArray(raw.stop_moves) || !raw.stop_moves.every(isStopMove))) {
    return bad("Every stop move needs a numeric price and a valid time.");
  }
  if (raw.r_size_cents != null && !isValidRSizeCents(raw.r_size_cents)) return bad("Trade R size must be whole cents between $1 and $100,000.");
  if (raw.stated_risk_r != null && !isValidStatedRiskR(raw.stated_risk_r)) return bad("Stated risk R must be between 0.01 and 10 (up to 2 decimal places).");
  let trade: TradeRecord;
  try {
    trade = normalizeTrade(raw as Parameters<typeof normalizeTrade>[0]);
  } catch (error) {
    return bad(error instanceof Error ? error.message : "This trade is not valid.");
  }
  const entryAt = Date.parse(trade.entry_time);
  const exitAt = Date.parse(trade.exit_time ?? "");
  if (!Number.isFinite(entryAt)) return bad("Entry time must be a valid date and time.");
  if (trade.status === "closed" && !Number.isFinite(exitAt)) return bad("Exit time must be a valid date and time.");
  if (trade.status === "closed" && exitAt <= entryAt) return bad("Exit time must be after entry time.");
  const future = validateFutureTimes(entryAt, trade.status === "open" ? null : exitAt, nowMs); // UX-09: a typo'd future date
  const futureError = future.entry ?? future.exit;
  if (futureError) return bad(futureError);
  if (trade.initial_stop_price != null && trade.initial_stop_set_at == null) trade.initial_stop_set_at = trade.entry_time; // UX-19
  const hasInitialStop = trade.initial_stop_price != null;
  const hasInitialStopTime = trade.initial_stop_set_at != null;
  if (hasInitialStop !== hasInitialStopTime) return bad("Initial stop price and set time go together.");
  if (hasInitialStopTime && !Number.isFinite(Date.parse(trade.initial_stop_set_at ?? ""))) {
    return bad("Initial stop set time must be a valid date and time.");
  }
  // Price, tick, quantity and entry-stop-side rules are the same ones the entry form enforces. A working stop with
  // movement history may legitimately lock profit on the other side of entry, so it gets only the tick check below.
  const stopAtEntry = trade.initial_stop_price ?? (trade.stop_moves?.length ? null : trade.stop_loss_price);
  const errors = validateTradeInput({
    symbol: trade.symbol, direction: trade.direction, quantity: trade.quantity,
    entry_price: trade.entry_price, exit_price: trade.status === "open" ? null : trade.exit_price,
    stop_loss_price: stopAtEntry, planned_target_price: trade.planned_target_price, key_level_price: trade.key_level_price,
  });
  const firstError = Object.values(errors)[0];
  if (firstError) return bad(firstError);
  if (trade.stop_loss_price != null && toTicks(trade.stop_loss_price, trade.symbol) == null) {
    return bad("The working stop must be a finite price on the contract's tick grid.");
  }
  if (trade.stop_moves?.some((move) => toTicks(move.price, trade.symbol) == null)) {
    return bad("Every stop move price must sit on the contract's tick grid.");
  }
  const moveError = stopMoveError(trade, entryAt, exitAt) ?? validateTradePartials(raw, trade); if (moveError) return bad(moveError); // 05 §3.1, docs/15 §2.3
  // risk_cents is computed, never accepted as given. A client value must match the computed one (null matches null).
  if (raw.risk_cents !== undefined && raw.risk_cents !== riskCents(trade)) {
    return bad("risk_cents is computed from entry, initial stop and quantity and did not match.");
  }
  return good(trade);
}

/** Money is integer cents. The sanitizer rounds a fractional amount silently, so the command layer refuses it first. */
/**
 * W10 boundary check: the classification fields must be known values and must agree with each other, so a write is
 * refused rather than silently reinterpreted (the reconciler lets `environment` win over `mode`).
 */
function classificationProblem(raw: Record<string, unknown>): string | null {
  const { environment, purpose, simulated_rules_kind: rules, lifecycle, mode, playbook_ids: playbooks } = raw;
  if (environment !== undefined && environment !== "trading" && environment !== "practice") return "Account environment must be trading or practice.";
  if (purpose !== undefined && !(ACCOUNT_PURPOSES as readonly unknown[]).includes(purpose)) return `Account purpose must be one of ${ACCOUNT_PURPOSES.join(", ")}.`;
  if (rules !== undefined && !(SIMULATED_RULES_KINDS as readonly unknown[]).includes(rules)) return `simulated_rules_kind must be one of ${SIMULATED_RULES_KINDS.join(", ")}.`;
  if (lifecycle !== undefined && !(ACCOUNT_LIFECYCLES as readonly unknown[]).includes(lifecycle)) return `Account lifecycle must be one of ${ACCOUNT_LIFECYCLES.join(", ")}.`;
  for (const field of ["target_reps", "target_sessions"] as const) {
    const value = raw[field];
    if (value != null && !(typeof value === "number" && Number.isSafeInteger(value) && value > 0)) return `${field} must be a whole number above 0, or null.`;
  }
  if (playbooks !== undefined && (!Array.isArray(playbooks) || playbooks.some((id) => typeof id !== "string"))) return "playbook_ids must be a list of playbook ids.";
  const practice = environment === undefined ? (mode === undefined ? undefined : mode === "replay") : environment === "practice";
  if (environment !== undefined && mode !== undefined && (mode === "replay") !== (environment === "practice")) {
    return "mode and environment disagree: a Practice account has mode replay, a Trading account does not.";
  }
  if (purpose !== undefined && practice !== undefined && (purpose === "practice") !== practice) {
    return "purpose and environment disagree: purpose practice belongs to Practice accounts only.";
  }
  if (rules !== undefined && rules !== "none" && practice === false) return "simulated_rules_kind is for Practice accounts.";
  return null;
}

export const accountParser = (raw: unknown): Parsed<TradingAccount> => {
  const rules = isObject(raw) && isObject(raw.rules) ? raw.rules : {};
  const wholeOrAbsent = (value: unknown) => value === undefined || value === null || Number.isInteger(value);
  if (!isObject(raw) || !Number.isInteger(raw.starting_balance_cents)) return bad("An account needs a whole-cent starting balance.");
  if (raw.r_size_cents != null && !isValidRSizeCents(raw.r_size_cents)) return bad("Account R size must be whole cents between $1 and $100,000.");
  if (raw.mode !== undefined && !isAccountMode(raw.mode)) return bad("Account mode must be eval, live, sim, or replay.");
  const classification = classificationProblem(raw);
  if (classification) return bad(classification);
  if (!["max_loss_cents", "daily_loss_cents", "profit_target_cents"].every((field) => wholeOrAbsent(rules[field]))) {
    return bad("Account limits are whole cents only.");
  }
  return oneOfList(sanitizeAccounts, "An account needs a name and a whole-cent starting balance.")(raw);
};

export const balanceCheckParser = (raw: unknown): Parsed<BalanceCheck> => {
  if (!isObject(raw) || !Number.isInteger(raw.balance_cents)) return bad("A balance check needs a whole-cent balance.");
  return oneOfList(sanitizeBalanceChecks, "A balance check needs an account, a time and a balance.")(raw);
};

export const planParser: Parser<CollectionRecordTypes["plans"]> = (raw) => {
  if (isObject(raw) && raw.levels !== undefined
    && (!Array.isArray(raw.levels) || raw.levels.some((level) => !sanitizePlannedLevel(level)))) {
    return bad("Every planned level needs a finite price and an integer tick price.");
  }
  if (isObject(raw) && raw.revisions !== undefined) {
    if (!Array.isArray(raw.revisions)) return bad("Plan revisions must be a list.");
    for (const revision of raw.revisions) {
      if (!sanitizePlanRevision(revision)) return bad("Every plan revision needs an id and a valid saved time.");
      if (isObject(revision) && revision.levels !== undefined
        && (!Array.isArray(revision.levels) || revision.levels.some((level) => !sanitizePlannedLevel(level)))) {
        return bad("Every revised level needs a finite price and an integer tick price.");
      }
    }
  }
  return one(sanitizePlanningSession, "A plan needs an id, a session date and a name.")(raw);
};

export const callParser: Parser<CollectionRecordTypes["calls"]> = (raw) => {
  if (isObject(raw)) {
    const hasPrice = raw.price != null;
    const hasPriceTicks = raw.price_ticks != null;
    if (hasPrice !== hasPriceTicks) return bad("A call's price and price in ticks go together.");
    if (hasPrice && (typeof raw.price !== "number" || !Number.isFinite(raw.price))) return bad("A call price must be finite.");
    if (hasPriceTicks && !Number.isSafeInteger(raw.price_ticks)) return bad("A call's price in ticks must be a whole number.");
  }
  return one(sanitizeCall, "This call does not match its kind (for example, a flip needs a signal direction).")(raw);
};

/** docs/06 §2: a review needs an id, a trading day, a scope and a time. Over-long text is refused here (the sanitizer cuts it). */
export const dailyReviewParser: Parser<DailyReview> = (raw) => {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id.trim()) return bad("A daily review needs an id.");
  if (!isValidSessionDate(raw.session_date)) return bad("A daily review needs a session date (YYYY-MM-DD).");
  if (raw.account_id != null && (typeof raw.account_id !== "string" || !raw.account_id.trim())) return bad("A daily review's account must be an id or null (whole day).");
  if (typeof raw.recorded_at !== "string" || !Number.isFinite(Date.parse(raw.recorded_at))) return bad("A daily review needs a valid recorded time.");
  if (raw.lesson !== undefined && (typeof raw.lesson !== "string" || raw.lesson.length > DAILY_REVIEW_LIMITS.lesson)) {
    return bad(`The lesson is at most ${DAILY_REVIEW_LIMITS.lesson} characters.`);
  }
  if (raw.points !== undefined && (!Array.isArray(raw.points) || raw.points.some((point) => !sanitizeReviewPoint(point) || (point as { text: string }).text.length > DAILY_REVIEW_LIMITS.pointText))) {
    return bad(`Every point needs a kind and text of at most ${DAILY_REVIEW_LIMITS.pointText} characters.`);
  }
  return one(sanitizeDailyReview, "This daily review is not valid.")(raw);
};

/** A challenge: `account_id` is optional (undefined or null = all accounts), and when given it must be a non-empty string (UX-08). */
export const parseChallengeRecord: Parser<ChallengeDefinition> = (raw) => {
  if (isObject(raw) && raw.account_id !== undefined && raw.account_id !== null
    && (typeof raw.account_id !== "string" || raw.account_id.trim() === "")) {
    return bad("A challenge's account must be a trading account id, or left out for all accounts.");
  }
  return one(sanitizeChallenge, "This challenge definition is not valid.")(raw);
};

/**
 * Freeze a trade's R size (04 §3.3, D-B) from its account, else the default, when it has none yet or when `force`
 * is set (its account changed). Trades that already carry a size keep it.
 */
export function withFrozenRSize(
  trade: TradeRecord,
  inputs: { accounts: TradingAccount[]; prefs: Parameters<typeof resolveRSize>[2] },
  force = false,
): TradeRecord {
  if (!force && trade.r_size_cents != null) return trade;
  return { ...trade, r_size_cents: resolveRSize({ ...trade, r_size_cents: null }, inputs.accounts, inputs.prefs).cents };
}
