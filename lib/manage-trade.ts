// The manage step: he takes a trade on a past chart, then the day plays on one candle at a time while he runs it.
// A deck whose id starts "manage-". Each picture carries its own candles (lib/manage-card.ts), so nothing else is read.
// Pure: every state is worked out again from the plan, his moves and how many minutes have been shown.
import { CALL_TICK, DEFAULT_REWARD, DEFAULT_STOP_POINTS } from "./swipe-call.ts";
import type { CallOwn } from "./swipe-call.ts";
import type { Candle } from "./trades.ts";

export const MANAGE_DECK_PREFIX = "manage-";
export const isManageDeck = (deck: { deck_id: string }) => deck.deck_id.startsWith(MANAGE_DECK_PREFIX);

/** Points a round trip costs. The same number as MogMech's waves/score_calls.py. */
export const MANAGE_COST = 0.744;
export const CANDLE_MINUTES = 5;
/** Moves one trade may hold, so a saved answer always fits. */
export const MAX_MOVES = 60;
/** The two fixed rules his trades are set beside. The trail is MogMech's stepped_trail.py with its own defaults. */
export const RULES = { breakeven: { at: 1 }, trail: { arm: 1.4, first: 0.5, step: 0.5, per: 0.9 } } as const;

export type Side = "long" | "short";
export interface Plan { side: Side; entry: number; stop: number; target: number }
/** `at` is how many minutes had been shown when he did it. It counts from the next minute; a sale is at the last price shown. */
export type Move =
  | { at: number; do: "stop" | "target"; price: number }
  | { at: number; do: "half" | "out" | "cancel" };

export type Ending = "stop" | "target" | "out" | "flat" | "not_filled" | "cancelled";
export interface Exit { minute: number; price: number; share: number }
export interface TradeState {
  status: "waiting" | "open" | "done";
  ending: Ending | null;
  stop: number;
  target: number;
  /** Share of the position still on. */
  left: number;
  /** Minutes from the start of the replay, or null while the entry waits. */
  filled: number | null;
  exits: Exit[];
  /** Banked so far and still open, in R of the first stop. Costs come off the banked part. */
  banked: number;
  open: number;
  best: number;
  worst: number;
}

export interface Tape { last: number; minutes: readonly Candle[] }
/** What a rule wants the stop to be, in R from the entry, once the trade has been this many R up. Null leaves it alone. */
type StopRule = (best: number) => number | null;

const sign = (side: Side) => (side === "long" ? 1 : -1);
export const riskOf = (plan: Plan) => Math.abs(plan.entry - plan.stop);
export const priceShown = (tape: Tape, shown: number) => (shown > 0 ? tape.minutes[shown - 1].close : tape.last);

/** The trade after `shown` minutes. The tape ends where the day is closed out. */
export function runTrade(tape: Tape, plan: Plan, moves: readonly Move[], shown: number, rule?: StopRule): TradeState {
  const s = sign(plan.side), risk = riskOf(plan), minutes = tape.minutes;
  const state: TradeState = {
    status: plan.entry === tape.last ? "open" : "waiting", ending: null, stop: plan.stop, target: plan.target,
    left: 1, filled: plan.entry === tape.last ? 0 : null, exits: [], banked: 0, open: 0, best: 0, worst: 0,
  };
  const sell = (minute: number, price: number, share: number) => {
    state.exits.push({ minute, price, share });
    state.banked += (share * (s * (price - plan.entry) - MANAGE_COST)) / risk;
    state.left -= share;
  };
  const finish = (ending: Ending, minute: number, price?: number) => {
    if (price !== undefined) sell(minute, price, state.left);
    state.status = "done"; state.ending = ending; state.open = 0; state.left = 0;
    return state;
  };
  let next = 0;
  const act = (minute: number): TradeState | null => {
    for (; next < moves.length && moves[next].at <= minute; next++) {
      const move = moves[next];
      if (move.do === "stop") state.stop = move.price;
      else if (move.do === "target") state.target = move.price;
      else if (move.do === "cancel") { if (state.status === "waiting") return finish("cancelled", minute); }
      else if (state.status !== "open") continue;
      else if (move.do === "out") return finish("out", minute, priceShown(tape, minute));
      else if (state.left === 1) sell(minute, priceShown(tape, minute), 0.5);
    }
    return null;
  };

  const end = Math.min(shown, minutes.length);
  for (let i = 0; i < end; i++) {
    const done = act(i);
    if (done) return done;
    const bar = minutes[i];
    let fresh = false;
    if (state.status === "waiting") {
      if (!(bar.low <= plan.entry && plan.entry <= bar.high)) {
        // Price reached his target without him.
        if (s * ((s > 0 ? bar.high : bar.low) - state.target) >= 0) return finish("not_filled", i + 1);
        continue;
      }
      state.status = "open"; state.filled = i; fresh = true;
    }
    const good = s > 0 ? bar.high : bar.low, bad = s > 0 ? bar.low : bar.high;
    // Stop first when one minute holds both. A minute that opens past the stop fills there, which is worse.
    if (s * (bad - state.stop) <= 0) {
      const price = fresh ? state.stop : s * Math.min(s * state.stop, s * bar.open);
      state.worst = Math.min(state.worst, (s * (price - plan.entry)) / risk);
      return finish("stop", i + 1, price);
    }
    state.worst = Math.min(state.worst, (s * (bad - plan.entry)) / risk);
    if (!fresh) {
      if (s * (good - state.target) >= 0) {
        state.best = Math.max(state.best, (s * (state.target - plan.entry)) / risk);
        return finish("target", i + 1, state.target);
      }
      state.best = Math.max(state.best, (s * (good - plan.entry)) / risk);
      const wanted = rule?.(state.best) ?? null;
      if (wanted !== null) state.stop = s * Math.max(s * state.stop, s * (plan.entry + s * wanted * risk));
    }
    state.open = (state.left * (s * (bar.close - plan.entry))) / risk;
  }
  const done = act(end);
  if (done) return done;
  if (end === minutes.length) return state.status === "waiting" ? finish("not_filled", end) : finish("flat", end, priceShown(tape, end));
  if (state.status === "open") state.open = (state.left * (s * (priceShown(tape, end) - plan.entry))) / risk;
  return state;
}

const breakeven: StopRule = (best) => (best >= RULES.breakeven.at ? 0 : null);
const trail: StopRule = (best) => {
  const { arm, first, step, per } = RULES.trail;
  return best < arm ? null : first + Math.floor((best - arm) / per + 1e-9) * step;
};

export type RuleName = "alone" | "breakeven" | "trail";
export const RULE_WORDS: Record<RuleName, string> = { alone: "Left alone", breakeven: "Stop to entry at +1R", trail: "Stepped trail, no target" };
/** The same entry and first stop under each fixed rule, with none of his moves. Null when the order never filled. */
export function runRules(tape: Tape, plan: Plan): Record<RuleName, number> | null {
  const all = tape.minutes.length;
  const alone = runTrade(tape, plan, [], all);
  if (alone.filled === null) return null;
  return {
    alone: alone.banked,
    breakeven: runTrade(tape, plan, [], all, breakeven).banked,
    trail: runTrade(tape, { ...plan, target: plan.side === "long" ? Infinity : -Infinity }, [], all, trail).banked,
  };
}

/** Minutes shown after one tap: one candle, or up to `candles`, stopping where he has something to decide. */
export function advance(tape: Tape, plan: Plan, moves: readonly Move[], shown: number, candles: number): number {
  const before = runTrade(tape, plan, moves, shown);
  let at = shown;
  for (let i = 0; i < candles && at < tape.minutes.length; i++) {
    at = Math.min(tape.minutes.length, at + CANDLE_MINUTES);
    const now = runTrade(tape, plan, moves, at);
    if (now.status !== before.status || (before.best < 1 && now.best >= 1)) break;
  }
  return at;
}

/** Why a new stop or target cannot stand at the last price, or null when it can. */
export function moveProblem(plan: Plan, move: "stop" | "target", price: number, last: number): string | null {
  const s = sign(plan.side);
  if (move === "stop" && s * (last - price) <= 0) return "Price is already past that stop. Use Get out.";
  if (move === "target" && s * (price - last) <= 0) return "Price is already past that target. Use Get out.";
  return null;
}

/** His moves with one more. A second move of the same line before the next candle replaces the first. */
export function withMove(moves: readonly Move[], move: Move): Move[] {
  const same = (m: Move) => m.at === move.at && m.do === move.do;
  return [...moves.filter((m) => !same(m)), move];
}

/** One-minute bars as 5-minute candles, from the first minute. */
export function fiveMinute(minutes: readonly Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < minutes.length; i += CANDLE_MINUTES) {
    const part = minutes.slice(i, i + CANDLE_MINUTES);
    out.push({
      time: part[0].time, open: part[0].open, close: part[part.length - 1].close,
      high: Math.max(...part.map((b) => b.high)), low: Math.min(...part.map((b) => b.low)), volume: part.reduce((sum, b) => sum + b.volume, 0),
    });
  }
  return out;
}

// ---- the saved answer ----

export interface ManageAnswer {
  plan: Plan;
  /** Which of the stop and target he set himself; the other is the page's 10 points or 1.5R. */
  own: CallOwn;
  moves: Move[];
  ending: Ending;
  /** Minutes shown when it ended. */
  shown: number;
  r: number;
  best: number;
  worst: number;
  rules: Record<RuleName, number> | null;
  /** Seconds on the plan, then on running the trade. */
  seconds: [number, number];
  /** Finished trades he had seen results for before this one. */
  seen: number;
  words: string;
}

const WORD = "manage ";
const DO = { stop: "s", target: "t", half: "h", out: "o", cancel: "c" } as const;
const UNDO = Object.fromEntries(Object.entries(DO).map(([word, letter]) => [letter, word])) as Record<string, Move["do"]>;
const ENDINGS: readonly Ending[] = ["stop", "target", "out", "flat", "not_filled", "cancelled"];
const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
export const MANAGE_WORDS_MAX = 200;

/** One line of text for the judgment's `reason`. */
export function manageReason(a: ManageAnswer): string {
  return WORD + JSON.stringify({
    v: 1, d: `${DEFAULT_STOP_POINTS}/${DEFAULT_REWARD}`, side: a.plan.side, entry: a.plan.entry, stop: a.plan.stop, target: a.plan.target,
    own: [a.own.stop ? 1 : 0, a.own.target ? 1 : 0],
    moves: a.moves.map((m) => ("price" in m ? [m.at, DO[m.do], m.price] : [m.at, DO[m.do]])),
    end: a.ending, shown: a.shown, r: r3(a.r), best: r3(a.best), worst: r3(a.worst),
    rules: a.rules && [r3(a.rules.alone), r3(a.rules.breakeven), r3(a.rules.trail)],
    secs: a.seconds.map(Math.round), seen: a.seen, ...(a.words.trim() ? { why: a.words.trim().slice(0, MANAGE_WORDS_MAX) } : {}),
  });
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const onTick = (v: unknown): v is number => num(v) && v > 0 && Number.isInteger(v / CALL_TICK);
const count = (v: unknown): v is number => num(v) && v >= 0 && Number.isInteger(v);

function readMoves(raw: unknown): Move[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_MOVES) return null;
  const out: Move[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || !count(item[0]) || typeof item[1] !== "string" || !Object.hasOwn(UNDO, item[1])) return null;
    const [at, letter, price] = item, what = UNDO[letter];
    if (out.length && at < out[out.length - 1].at) return null;
    if (what === "stop" || what === "target") { if (item.length !== 3 || !onTick(price)) return null; out.push({ at, do: what, price }); }
    else if (item.length === 2) out.push({ at, do: what });
    else return null;
  }
  return out;
}

/** A plan whose stop and target sit on opposite sides of its entry, or null. */
export function readPlan(raw: unknown): Plan | null {
  const p = raw as Partial<Plan> | null;
  if (!p || !onTick(p.entry) || !onTick(p.stop) || !onTick(p.target) || (p.side !== "long" && p.side !== "short")) return null;
  const s = sign(p.side);
  return s * (p.entry - p.stop) > 0 && s * (p.target - p.entry) > 0 ? { side: p.side, entry: p.entry, stop: p.stop, target: p.target } : null;
}

/** A saved trade, read back. Null for any other text, so nothing else can be saved as one. */
export function parseManageReason(reason: string): ManageAnswer | null {
  if (!reason.startsWith(WORD)) return null;
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(reason.slice(WORD.length)); } catch { return null; }
  if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
  const plan = readPlan(raw), moves = readMoves(raw.moves), own = raw.own, secs = raw.secs, rules = raw.rules, why = raw.why ?? "";
  if (!plan || !moves || !ENDINGS.includes(raw.end as Ending) || !count(raw.shown) || !num(raw.r) || !num(raw.best) || !num(raw.worst) || !count(raw.seen)) return null;
  if (!Array.isArray(own) || own.length !== 2 || !own.every((v) => v === 0 || v === 1)) return null;
  if (!Array.isArray(secs) || secs.length !== 2 || !secs.every(count)) return null;
  if (rules !== null && !(Array.isArray(rules) && rules.length === 3 && rules.every(num))) return null;
  if (typeof why !== "string" || why.length > MANAGE_WORDS_MAX) return null;
  return {
    plan, moves, own: { stop: own[0] === 1, target: own[1] === 1 }, ending: raw.end as Ending, shown: raw.shown, r: raw.r, best: raw.best, worst: raw.worst,
    rules: rules && { alone: rules[0], breakeven: rules[1], trail: rules[2] }, seconds: [secs[0], secs[1]], seen: raw.seen, words: why,
  };
}

/** Trades that filled, in the order saved, with his average and each rule's over the same trades. */
export function sessionSummary(answers: readonly ManageAnswer[]) {
  const filled = answers.filter((a) => a.rules !== null && a.ending !== "cancelled" && a.ending !== "not_filled");
  const mean = (of: (a: ManageAnswer) => number) => (filled.length ? filled.reduce((sum, a) => sum + of(a), 0) / filled.length : 0);
  return { trades: filled.length, yours: mean((a) => a.r), rules: { alone: mean((a) => a.rules!.alone), breakeven: mean((a) => a.rules!.breakeven), trail: mean((a) => a.rules!.trail) } };
}

// ---- a trade in progress, kept on the device so a reload cannot rewind it ----

export interface InProgress { plan: Plan; own: CallOwn; moves: Move[]; shown: number; seconds: [number, number]; words: string }
export function readInProgress(text: string | null): InProgress | null {
  try {
    const raw = JSON.parse(text ?? "null") as InProgress | null;
    if (!raw || typeof raw !== "object") return null;
    const plan = readPlan(raw.plan);
    const moves = Array.isArray(raw.moves) ? readMoves(raw.moves.map((m) => ("price" in m ? [m.at, DO[m.do], m.price] : [m.at, DO[m.do]]))) : null;
    if (!plan || !moves || !count(raw.shown) || !Array.isArray(raw.seconds) || !raw.seconds.every(num) || typeof raw.words !== "string") return null;
    return { plan, moves, own: { stop: raw.own?.stop === true, target: raw.own?.target === true }, shown: raw.shown, seconds: [raw.seconds[0], raw.seconds[1]], words: raw.words.slice(0, MANAGE_WORDS_MAX) };
  } catch { return null; }
}
