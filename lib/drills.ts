// CD-2a drill cards (docs/23 §4, OD-46): pure deck selection, eligibility, the sealed cut and scoring.
// No storage and no React. Answers live in `mogmine-drills-v1` (CD-2b) and never touch `take_again`.
import { TIMEFRAME_MINUTES, isOpen, processRead } from "./trades.ts";
import { resolveRSize, resultR } from "./r-size.ts";
import type { Candle, RSizeOptions, Timeframe, TradeRecord } from "./trades.ts";
import { spokeById, spokeIdFor, userSetSpokes } from "./mood.ts";
import type { MoodRecord, MoodSpokeRegistry } from "./mood.ts";
import { summarizeAccountView } from "./split-stats.ts";
import type { AccountScopeOptions, EnvironmentBands } from "./split-stats.ts";

const DAY_MS = 86_400_000;
/** Same-day recall spoils a drill (BET-03): only trades older than this are dealt. */
export const DRILL_MIN_AGE_MS = 7 * DAY_MS;
/** A missed trade comes back after 1, then 3, then 7 days, then retires until missed again (§4.3). */
export const MISS_INTERVALS_DAYS = [1, 3, 7] as const;
/** Take-vs-pass averages are shown only after this many answered *Take it?* drills (§4.5). */
export const DRILL_SCORE_MIN_ANSWERS = 30;

export type DrillKind = "take_it";
/** What a *Take it?* front hides (§4.1), recorded on every answer (B-63, UX-52). */
export const DRILL_HIDDEN: readonly string[] = ["bars_after_entry", "entry_bar", "exit", "result", "tags", "notes", "mood"];
export type DrillAnswer = "take" | "smaller" | "pass";

export interface DrillRecord {
  id: string;
  user_id: string;
  trade_id: string;
  kind: DrillKind;
  answer: DrillAnswer;
  answered_at: string; // ISO UTC
  /** What the front hid (B-63, UX-52). */
  hidden: readonly string[];
  /** The trade's playbook when the answer was given. Absent on answers saved before this was recorded. */
  playbook_id?: string | null;
  /** The playbook version in force for the trade when the answer was given, when known. */
  playbook_version?: number | null;
  /** The frozen checklist rule the reveal teaches for this trade (see drillRevealRuleNote), when there is one. */
  rule_id?: string | null;
  /** The exact question shown with this answer, e.g. "Take it?". */
  question?: string;
}

export type DrillSkip = "open" | "sample" | "too_recent" | "no_bars";

type DrillTrade = Pick<TradeRecord, "id" | "entry_time" | "exit_time" | "is_sample"> & Partial<Pick<TradeRecord, "status">>;

/** Why a trade cannot be drilled now, or null when it can. `hasBars` is whether the candle cache holds it. */
export function drillSkipReason(trade: DrillTrade, now: number, hasBars: boolean): DrillSkip | null {
  if (isOpen(trade)) return "open";
  if (trade.is_sample) return "sample";
  const entry = Date.parse(trade.entry_time);
  if (!Number.isFinite(entry) || now - entry < DRILL_MIN_AGE_MS) return "too_recent";
  // Yahoo drops 1m after 30 days: a trade with no saved bars is skipped and counted, never drawn empty.
  if (!hasBars) return "no_bars";
  return null;
}

export interface Deck {
  trade_ids: string[];
  /** Counts of trades left out, for "3 trades skipped: no saved bars". */
  skipped: Partial<Record<DrillSkip, number>>;
  byEnvironment?: EnvironmentBands<Deck>;
}

/** A seeded shuffle, so a deck is reproducible in tests and stable while a drill is open. */
function shuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = (seed >>> 0) || 1;
  for (let i = out.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function eligible(trades: readonly TradeRecord[], now: number, hasBars: (id: string) => boolean) {
  const skipped: Deck["skipped"] = {};
  const ok = trades.filter((trade) => {
    const reason = drillSkipReason(trade, now, hasBars(trade.id));
    if (reason) skipped[reason] = (skipped[reason] ?? 0) + 1;
    return !reason;
  });
  return { ok, skipped };
}

/** Warm-up: five random eligible trades. */
export function warmupDeck(trades: readonly TradeRecord[], now: number, hasBars: (id: string) => boolean, seed: number, size = 5, opts?: AccountScopeOptions): Deck {
  return summarizeAccountView(trades, opts, (band) => {
    const { ok, skipped } = eligible(band, now, hasBars);
    return { trade_ids: shuffle(ok.map((trade) => trade.id), seed).slice(0, size), skipped };
  });
}

/** One playbook's eligible trades, oldest first. */
export function playbookDeck(trades: readonly TradeRecord[], playbookId: string, now: number, hasBars: (id: string) => boolean, opts?: AccountScopeOptions): Deck {
  return summarizeAccountView(trades, opts, (band) => {
    const { ok, skipped } = eligible(band.filter((trade) => trade.playbook_id === playbookId), now, hasBars);
    return { trade_ids: ok.sort((a, b) => Date.parse(a.entry_time) - Date.parse(b.entry_time)).map((trade) => trade.id), skipped };
  });
}

/**
 * Whether an answer disagreed with the result (§4.3): *Take it* on a losing trade that broke its rules, or
 * *Pass* on a winning trade that followed them. Null when the trade has no R or no process read to judge by.
 */
export function isMiss(answer: DrillAnswer, trade: TradeRecord, opts?: RSizeOptions): boolean | null {
  const r = resultR(trade, resolveRSize(trade, opts?.accounts, opts?.prefs));
  const process = processRead(trade);
  if (r == null || process == null) return null;
  if (answer === "take") return r < 0 && process === "broken";
  if (answer === "pass") return r > 0 && process === "clean";
  return false;
}

/** When a trade is next due in the misses deck, or null when it is not in it. */
export function missDueAt(trade: TradeRecord, records: readonly DrillRecord[], opts?: RSizeOptions): number | null {
  const answers = records
    .filter((record) => record.trade_id === trade.id && record.kind === "take_it")
    .sort((a, b) => Date.parse(a.answered_at) - Date.parse(b.answered_at));
  let lastMiss = -1;
  answers.forEach((record, index) => { if (isMiss(record.answer, trade, opts)) lastMiss = index; });
  if (lastMiss < 0) return null;
  const reviewsSince = answers.length - 1 - lastMiss;
  if (reviewsSince >= MISS_INTERVALS_DAYS.length) return null;
  return Date.parse(answers[answers.length - 1].answered_at) + MISS_INTERVALS_DAYS[reviewsSince] * DAY_MS;
}

/** Misses that are due now, longest overdue first. */
export function missesDeck(trades: readonly TradeRecord[], records: readonly DrillRecord[], now: number, hasBars: (id: string) => boolean, opts?: AccountScopeOptions): Deck {
  return summarizeAccountView(trades, opts, (band) => {
    const { ok, skipped } = eligible(band, now, hasBars);
    const due = ok.flatMap((trade) => {
      const at = missDueAt(trade, records, opts);
      return at != null && at <= now ? [{ id: trade.id, at }] : [];
    });
    return { trade_ids: due.sort((a, b) => a.at - b.at).map(({ id }) => id), skipped };
  });
}

/**
 * The sealed front: only bars that closed by the entry. The entry bar itself is hidden, because its high,
 * low and close include prices after the fill.
 */
export function cutAtEntry(bars: readonly Candle[], entryTime: string, timeframe: Timeframe): Candle[] {
  const entry = Date.parse(entryTime);
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  return bars.filter((bar) => bar.time + barMs <= entry);
}

export interface TakeVsPass {
  /** Latest *Take it?* answer per trade, so a trade drilled ten times counts once. */
  take: { n: number; avgR: number | null };
  smaller: { n: number; avgR: number | null };
  pass: { n: number; avgR: number | null };
  /** Answered trades with no resolvable account R, left out of every average and of the accuracy. */
  noR: number;
  /** Share of the same answers that agreed with the result (`isMiss`). `noProcess` counts answers left out because the trade has an R but no rules to judge by. */
  accuracy: { accurate: number; graded: number; noProcess: number };
  /** True once there are enough answers to show the comparison (§4.5). */
  ready: boolean;
  byEnvironment?: EnvironmentBands<TakeVsPass>;
}

/** Average R of trades answered *Take it* against those answered *Pass* (§4.5), and how often the same answers were accurate. */
export function takeVsPass(records: readonly DrillRecord[], trades: readonly TradeRecord[], opts?: AccountScopeOptions): TakeVsPass {
  return summarizeAccountView(trades, opts, (band) => scoreAnswers(records, band, opts));
}

function scoreAnswers(records: readonly DrillRecord[], trades: readonly TradeRecord[], opts?: RSizeOptions): TakeVsPass {
  const byId = new Map(trades.map((trade) => [trade.id, trade]));
  const latest = new Map<string, DrillRecord>();
  for (const record of records) {
    if (record.kind !== "take_it" || !byId.has(record.trade_id)) continue;
    const seen = latest.get(record.trade_id);
    if (!seen || Date.parse(record.answered_at) > Date.parse(seen.answered_at)) latest.set(record.trade_id, record);
  }
  const groups: Record<DrillAnswer, number[]> = { take: [], smaller: [], pass: [] };
  const accuracy = { accurate: 0, graded: 0, noProcess: 0 };
  let noR = 0;
  for (const record of latest.values()) {
    const trade = byId.get(record.trade_id)!;
    const r = resultR(trade, resolveRSize(trade, opts?.accounts, opts?.prefs));
    if (r == null) { noR += 1; continue; }
    groups[record.answer].push(r);
    const miss = isMiss(record.answer, trade, opts);
    if (miss == null) accuracy.noProcess += 1;
    else {
      accuracy.graded += 1;
      if (!miss) accuracy.accurate += 1;
    }
  }
  const summary = (values: number[]) => ({ n: values.length, avgR: values.length ? values.reduce((sum, r) => sum + r, 0) / values.length : null });
  return {
    take: summary(groups.take), smaller: summary(groups.smaller), pass: summary(groups.pass), noR, accuracy,
    ready: latest.size >= DRILL_SCORE_MIN_ANSWERS,
  };
}

export interface DrillRevealRuleNote {
  kind: "broken" | "clean" | "none";
  /** The first unchecked frozen rule when broken, else the first rule. Null when there are no rules. */
  ruleLabel: string | null;
  /** The id of that same rule, so an answer can record which rule it was shown against. */
  ruleId: string | null;
  followed: number;
  total: number;
}

/**
 * docs/23 §9: which frozen checklist rule to teach on the reveal. A trade with an unchecked rule names its first
 * broken rule; a trade with every rule checked is clean; a trade with no frozen checklist teaches nothing.
 */
export function drillRevealRuleNote(trade: Pick<TradeRecord, "playbook_id" | "checklist_state">): DrillRevealRuleNote {
  const items = trade.checklist_state ?? [];
  const total = items.length;
  if (!total) return { kind: "none", ruleLabel: null, ruleId: null, followed: 0, total: 0 };
  const followed = items.filter((item) => item.checked).length;
  if (followed < total) {
    const broken = items.find((item) => !item.checked)!;
    return { kind: "broken", ruleLabel: broken.label, ruleId: broken.id, followed, total };
  }
  return { kind: "clean", ruleLabel: items[0].label, ruleId: items[0].id, followed, total };
}

// docs/23 §7: the pre-open warm-up runs Monday to Friday, 06:00 up to the 09:30 ET open (Eastern time, DST-aware).
const PRE_OPEN_START_MIN = 6 * 60;
const PRE_OPEN_END_MIN = 9 * 60 + 30;
const WEEKDAYS = new Set(["Mon", "Tue", "Wed", "Thu", "Fri"]);
const easternParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/**
 * docs/23 §7: show the 5-card warm-up prompt on Today before the open, when at least one closed, real trade is old
 * enough to drill. The clock is read in America/New_York through Intl, so DST shifts are handled.
 */
type WarmupWindow = { show: boolean; eligibleCount: number };

export function isPreOpenWarmupWindow(
  trades: readonly TradeRecord[], nowMs: number, opts?: AccountScopeOptions,
): WarmupWindow & { byEnvironment?: EnvironmentBands<WarmupWindow> } {
  const parts = easternParts.formatToParts(new Date(nowMs));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const minutes = (Number.parseInt(read("hour"), 10) % 24) * 60 + (Number.parseInt(read("minute"), 10) || 0);
  const inWindow = WEEKDAYS.has(read("weekday")) && minutes >= PRE_OPEN_START_MIN && minutes < PRE_OPEN_END_MIN;
  return summarizeAccountView(trades, opts, (band) => {
    const eligibleCount = band.filter((trade) => drillSkipReason(trade, nowMs, true) === null).length;
    return { show: inWindow && eligibleCount >= 1, eligibleCount };
  });
}

// Mood suggestions and historical rescoring use recorded trade evidence.
const round2 = (value: number) => Math.round(value * 100) / 100;

/** A suggestion is shown for Accept / Adjust. It is never a score until the trader accepts it (UX-33). */
export interface MoodSuggestion {
  trade_id: string;
  spoke_set_version: number;
  scores: Record<string, number>;
  evidence: Record<string, string>;
  /** Emotions the text names that are not spokes yet. */
  candidates: Array<{ label: string; evidence: string }>;
  model: string;
  captured_at: string | null;
  created_at: string;
}

/** The on-device phrase matcher. It only scores what the text says; no cue means unknown, not 0. */
export const LOCAL_MOOD_MODEL = "mogmine-phrases-v1";

type Cue = [RegExp, number];

/** Phrases per spoke. Values are the score a clear statement of that feeling suggests. */
const SPOKE_CUES: Record<string, Cue[]> = {
  calm: [[/\bpatien(t|ce|tly)\b/, 0.8], [/\bcalm\b/, 0.8], [/\bwaited for\b/, 0.7], [/\bheld through\b/, 0.7], [/\blet (it|the target) (fill|work|play out)\b/, 0.7], [/\bno rush\b/, 0.7]],
  confidence: [[/\bconfident\b/, 0.8], [/\bconviction\b/, 0.8], [/\bclear read\b/, 0.7], [/\btextbook\b/, 0.7], [/\bsized up\b/, 0.6]],
  hope: [[/\bhop(e|ed|ing)\b/, 0.7], [/\bmoved (my|the) stop\b/, 0.75], [/\bpray(ed|ing)?\b/, 0.8], [/\bwould come back\b/, 0.7], [/\bgive it (more )?room\b/, 0.6]],
  fomo: [[/\bfomo\b/, 0.9], [/\bchas(e|ed|ing)\b/, 0.85], [/\bdid ?n[o']t want to miss\b/, 0.85], [/\bbefore it was confirmed\b/, 0.7], [/\bjumped in\b/, 0.7], [/\bafraid to miss\b/, 0.85]],
  fear: [[/\bscared\b/, 0.8], [/\bnervous\b/, 0.7], [/\bafraid\b/, 0.75], [/\bfear(ful)?\b/, 0.8], [/\bpanick?(ed|ing)?\b/, 0.9], [/\bflinch(ed)?\b/, 0.7], [/\btook (everything|it all) off\b/, 0.6]],
  frustration: [[/\bfrustrat(ed|ing|ion)\b/, 0.8], [/\brevenge\b/, 0.9], [/\bangry\b/, 0.8], [/\btilt(ed)?\b/, 0.85], [/\bmake it back\b/, 0.85], [/\bpissed\b/, 0.85], [/\bannoyed\b/, 0.7]],
};

/** Emotions the matcher can name that are not starting spokes. They become candidates (and score once added). */
const CANDIDATE_CUES: Record<string, { label: string; cues: Cue[] }> = {
  boredom: { label: "Boredom", cues: [[/\bbored(om)?\b/, 0.8], [/\bnothing (else )?to do\b/, 0.7]] },
  overconfidence: { label: "Overconfidence", cues: [[/\bover-?confiden(t|ce)\b/, 0.8], [/\bcocky\b/, 0.85], [/\bcould ?n[o']t lose\b/, 0.85]] },
  greed: { label: "Greed", cues: [[/\bgreed(y)?\b/, 0.8], [/\bwanted more\b/, 0.7]] },
  impatience: { label: "Impatience", cues: [[/\bimpatien(t|ce)\b/, 0.8], [/\bcould ?n[o']t wait\b/, 0.75]] },
  regret: { label: "Regret", cues: [[/\bregret(ted)?\b/, 0.8], [/\bshould have\b/, 0.6]] },
  relief: { label: "Relief", cues: [[/\brelie(f|ved)\b/, 0.8]] },
  fatigue: { label: "Fatigue", cues: [[/\btired\b/, 0.75], [/\bexhausted\b/, 0.85], [/\bdrained\b/, 0.75]] },
  doubt: { label: "Doubt", cues: [[/\bdoubt(ed|ing)?\b/, 0.75], [/\bhesitat(ed|ing|ion)\b/, 0.7], [/\bsecond-?guess/, 0.75]] },
};

const NEGATION = /\b(not|never|no|wasn'?t|didn'?t|don'?t|wasnt|isn'?t|without)\s+(\w+\s+)?$/;

function sentences(text: string) {
  return text.split(/(?<=[.!?\n])\s+/).map((part) => part.trim()).filter(Boolean);
}

/** A quote of at most `max` characters around the match, cut at word edges. */
function quote(sentence: string, index: number, length: number, max = 90) {
  if (sentence.length <= max) return sentence;
  let start = Math.max(0, Math.min(index - Math.floor((max - length) / 2), sentence.length - max));
  let end = start + max;
  if (start > 0) {
    const space = sentence.indexOf(" ", start);
    if (space >= 0 && space < index) start = space + 1;
  }
  if (end < sentence.length) {
    const space = sentence.lastIndexOf(" ", end);
    if (space > index + length) end = space;
  }
  return `${start > 0 ? "…" : ""}${sentence.slice(start, end)}${end < sentence.length ? "…" : ""}`;
}

function matchCues(text: string, cues: Cue[]): { value: number; evidence: string } | null {
  let best: { value: number; evidence: string } | null = null;
  for (const sentence of sentences(text)) {
    const lower = sentence.toLowerCase();
    for (const [pattern, value] of cues) {
      const match = pattern.exec(lower);
      if (!match) continue;
      if (NEGATION.test(lower.slice(0, match.index))) continue;
      if (!best || value > best.value) best = { value, evidence: quote(sentence, match.index, match[0].length) };
    }
  }
  return best;
}

/**
 * Suggest scores from note or transcript text with the on-device phrase matcher. Scores only spokes the
 * text speaks to, each with its evidence quote. Emotions outside the registry come back as candidates.
 */
export function suggestMoodFromText(text: string, registry: MoodSpokeRegistry, meta: { trade_id: string; now: string; captured_at?: string | null }): MoodSuggestion {
  const scores: Record<string, number> = {};
  const evidence: Record<string, string> = {};
  const candidates: MoodSuggestion["candidates"] = [];
  const known = new Set(registry.spokes.map((spoke) => spoke.id));
  for (const spoke of registry.spokes) {
    const cues = SPOKE_CUES[spoke.id] ?? CANDIDATE_CUES[spoke.id]?.cues ?? [];
    const hit = matchCues(text, cues);
    if (hit) { scores[spoke.id] = hit.value; evidence[spoke.id] = hit.evidence; }
  }
  for (const [id, candidate] of Object.entries(CANDIDATE_CUES)) {
    if (known.has(id)) continue;
    const hit = matchCues(text, candidate.cues);
    if (hit) candidates.push({ label: candidate.label, evidence: hit.evidence });
  }
  return { trade_id: meta.trade_id, spoke_set_version: registry.version, scores, evidence, candidates, model: LOCAL_MOOD_MODEL, captured_at: meta.captured_at ?? null, created_at: meta.now };
}

const squash = (text: string) => text.toLowerCase().replace(/[“”"]/g, "").replace(/…/g, "").replace(/\s+/g, " ").trim();

/** Whether a quote really appears in the source (ellipses stand for cut text). */
function quoteInText(evidence: string, source: string) {
  const haystack = squash(source);
  return evidence.split("…").map(squash).filter(Boolean).every((piece) => haystack.includes(piece));
}

export type ParseMoodResult = { ok: true; suggestion: MoodSuggestion } | { ok: false; error: string };

/**
 * The contract for the AI auto-parser's mood output (docs/18 §4). Accepts
 * `{ scores: {spoke: number}, evidence: {spoke: string}, candidates?: [{label, evidence}] }`.
 * Rejects scores outside 0–1, a score without evidence, and evidence that is not a quote of the text.
 * A score for a spoke that is not in the registry becomes a candidate instead.
 */
export function parseMoodSuggestion(raw: unknown, registry: MoodSpokeRegistry, sourceText: string, meta: { trade_id: string; model: string; now: string; captured_at?: string | null }): ParseMoodResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Not an object" };
  const input = raw as { scores?: unknown; evidence?: unknown; candidates?: unknown };
  if (!input.scores || typeof input.scores !== "object" || Array.isArray(input.scores)) return { ok: false, error: "Missing scores" };
  const evidenceIn = input.evidence && typeof input.evidence === "object" && !Array.isArray(input.evidence) ? (input.evidence as Record<string, unknown>) : {};
  const known = new Set(registry.spokes.map((spoke) => spoke.id));
  const scores: Record<string, number> = {};
  const evidence: Record<string, string> = {};
  const candidates: MoodSuggestion["candidates"] = [];
  for (const [key, value] of Object.entries(input.scores as Record<string, unknown>)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) return { ok: false, error: `Score for ${key} is not between 0 and 1` };
    const quoteText = evidenceIn[key];
    if (typeof quoteText !== "string" || !quoteText.trim()) return { ok: false, error: `Score for ${key} has no evidence` };
    if (!quoteInText(quoteText, sourceText)) return { ok: false, error: `Evidence for ${key} is not in the text` };
    const id = spokeIdFor(key);
    if (known.has(id)) { scores[id] = round2(value); evidence[id] = quoteText.trim(); }
    else candidates.push({ label: key.trim(), evidence: quoteText.trim() });
  }
  if (Array.isArray(input.candidates)) {
    for (const item of input.candidates) {
      if (!item || typeof item !== "object") continue;
      const { label, evidence: said } = item as { label?: unknown; evidence?: unknown };
      if (typeof label !== "string" || !label.trim() || label.trim().length > 40) continue;
      if (typeof said !== "string" || !quoteInText(said, sourceText)) continue;
      if (known.has(spokeIdFor(label)) || candidates.some((existing) => spokeIdFor(existing.label) === spokeIdFor(label))) continue;
      candidates.push({ label: label.trim(), evidence: said.trim() });
    }
  }
  return { ok: true, suggestion: { trade_id: meta.trade_id, spoke_set_version: registry.version, scores, evidence, candidates, model: meta.model, captured_at: meta.captured_at ?? null, created_at: meta.now } };
}

/** All the trader's own words on a trade, in the order they were written. */
export function moodSourceText(trade: Pick<TradeRecord, "pre_trade_thesis" | "management_notes" | "note" | "post_exit_notes">) {
  return [trade.pre_trade_thesis, trade.management_notes, trade.note, trade.post_exit_notes].map((part) => part.trim()).filter(Boolean).join("\n");
}

/**
 * Score a newly added spoke on past trades from their own text, so old and new shapes stay comparable.
 * Only the new spoke is scored; trades where the trader set it by hand, or whose text does not speak to
 * it, are left alone (unknown). The capture time of old text is not known, so `captured_at` is null.
 */
export function rescoreForNewSpoke(
  trades: TradeRecord[],
  records: MoodRecord[],
  registry: MoodSpokeRegistry,
  spokeId: string,
  meta: { now: string; makeId: (trade: TradeRecord) => string; textFor?: (trade: TradeRecord) => string },
): MoodRecord[] {
  if (!spokeById(registry, spokeId)) return [];
  const textFor = meta.textFor ?? moodSourceText;
  return trades.flatMap((trade) => {
    if (userSetSpokes(trade.id, records).has(spokeId)) return [];
    const text = textFor(trade);
    if (!text) return [];
    const suggestion = suggestMoodFromText(text, registry, { trade_id: trade.id, now: meta.now, captured_at: null });
    const value = suggestion.scores[spokeId];
    if (value == null) return [];
    return [{
      id: meta.makeId(trade),
      trade_id: trade.id,
      spoke_set_version: registry.version,
      scores: { [spokeId]: value },
      evidence: { [spokeId]: suggestion.evidence[spokeId] },
      source: "voice_ai" as const,
      model: suggestion.model,
      captured_at: null,
      created_at: meta.now,
    }];
  });
}
