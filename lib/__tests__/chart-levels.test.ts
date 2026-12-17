import test from "node:test";
import assert from "node:assert/strict";
import {
  adrHistorySessionWindows, levelColorSlot, levelLines, levelRole, missingCandleLevels,
  planLevelsAsOf, plannedLineSources, stackLabels, tradeLevelReport, tradeLevelWindows, tradeLevels,
} from "../chart-levels.ts";
import type { LevelCandles } from "../chart-levels.ts";
import { adrHistoryDates, computeAdrBands, computeLevelsFromInputs } from "../levels.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";
import fixture from "../../fixtures/levelsets/MES-2026-11-12.json" with { type: "json" };
import { createPlannedLevel, newPlanningSession } from "../plans.ts";
import type { PlanningSession } from "../plans.ts";
import { sanitizePlanningSession } from "../plans-store.ts";

const minute = 60_000;
const flat = (from: string, to: string, price: number, step = minute): Candle[] => Array.from(
  { length: (Date.parse(to) - Date.parse(from)) / step },
  (_, i) => ({ time: Date.parse(from) + i * step, open: price, high: price, low: price, close: price, volume: 1 }),
);
const nov12 = computeLevelsFromInputs({ symbol: "MES", sessionDate: fixture.session_date, inputs: fixture.inputs });

test("roles follow docs/12 §5: ADR yellow, opens/pivot/settlement neutral, others by side of price", () => {
  const at = (key: string) => nov12.find((level) => level.key === key)!;
  assert.equal(levelRole(at("adr_low"), 7600), "adr");
  assert.equal(levelRole(at("pdc"), 7600), "neutral");
  assert.equal(levelRole(at("globex_open"), 7600), "neutral");
  assert.equal(levelRole(at("pdh_globex"), 7600), "resistance");
  assert.equal(levelRole(at("pdl_globex"), 7600), "support");
  assert.equal(levelRole({ type: "onh", price: 7600 }, 7600), "neutral");
});

test("levels at one tick share one pill, highest price first, ADR wins the colour", () => {
  const lines = levelLines(nov12, 7600, "MES");
  const ticks = lines.map((line) => line.price_ticks);
  assert.deepEqual(ticks, [...ticks].sort((a, b) => b - a));
  assert.equal(new Set(ticks).size, ticks.length);
  // PDH Globex and PDH RTH both printed 7671.50; ADR inner low and PDL RTH share 7593.
  assert.equal(lines.find((line) => line.price === 7671.5)?.label, "7671.50 PDH Globex / PDH RTH");
  const shared = lines.find((line) => line.price === 7593)!;
  assert.equal(shared.role, "adr");
  assert.deepEqual(shared.keys.sort(), ["adr_inner_low", "pdl_rth"]);
});

test("same-session levels start at the bar that formed them; prior-day levels run from the left edge", () => {
  const lines = levelLines(nov12, 7600, "MES");
  assert.equal(lines.find((line) => line.keys.includes("onl"))?.startAt, Date.parse("2026-11-12T07:17:00-06:00"));
  assert.equal(lines.find((line) => line.keys.includes("pdl_globex"))?.startAt, null);
  // A group with any prior-day member draws from the edge.
  assert.equal(lines.find((line) => line.price === 7593)?.startAt, null);
});

test("stacked labels never overlap, keep input order and stay inside the pane", () => {
  const placed = stackLabels([100, 102, 101, 300], 16, 0, 400);
  const sorted = [...placed].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i += 1) assert.ok(sorted[i] - sorted[i - 1] >= 16 - 1e-9);
  assert.equal(placed[0], 100);
  assert.equal(placed[3], 300);
  const bottom = stackLabels([395, 396], 16, 0, 400);
  assert.ok(Math.max(...bottom) <= 392 && Math.min(...bottom) >= 8);
  const top = stackLabels([-20, 1], 16, 0, 400);
  assert.deepEqual(top, [8, 24]);
});

test("windows are the prior session and the trade's session up to entry, across the November DST change", () => {
  // Mon Nov 2 2026 (after the Nov 1 change): prior session is Fri Oct 30, which ran on EDT.
  const windows = tradeLevelWindows("2026-11-02T15:00:00Z");
  assert.equal(windows.sessionDate, "2026-11-02");
  assert.equal(new Date(windows.prior.from).toISOString(), "2026-10-29T22:00:00.000Z");
  assert.equal(new Date(windows.prior.to).toISOString(), "2026-10-30T21:00:00.000Z");
  assert.equal(new Date(windows.today!.from).toISOString(), "2026-11-01T23:00:00.000Z");
  assert.equal(windows.today!.to, Date.parse("2026-11-02T15:00:00Z"));
  // A Saturday entry belongs to Monday's session, which has not opened: no same-session window.
  assert.equal(tradeLevelWindows("2026-11-07T15:00:00Z").today, null);
});

test("trade levels read prior-session and overnight bars as of entry, never after it", () => {
  const trade = { symbol: "MES", entry_time: "2026-11-12T15:00:00Z" };
  const prior = [
    ...flat("2026-11-10T23:00:00Z", "2026-11-11T14:30:00Z", 7600),
    ...flat("2026-11-11T14:30:00Z", "2026-11-11T21:00:00Z", 7650),
    ...flat("2026-11-11T21:00:00Z", "2026-11-11T22:00:00Z", 7640),
  ];
  const today = [
    ...flat("2026-11-11T23:00:00Z", "2026-11-12T14:30:00Z", 7620),
    // After entry: must not move ONH or anything else.
    ...flat("2026-11-12T15:00:00Z", "2026-11-12T16:00:00Z", 9999),
  ];
  const levels = tradeLevels(trade, { candles: prior, baseTimeframe: "1m" }, { candles: today, baseTimeframe: "1m" })!;
  const price = Object.fromEntries(levels.map((level) => [level.key, level.price]));
  assert.equal(price.pdh_globex, 7650);
  assert.equal(price.pdl_globex, 7600);
  assert.equal(price.rth_open, 7650);
  assert.equal(price.globex_open, 7620);
  assert.equal(price.onh, 7620);
  assert.ok(!Object.values(price).includes(9999));
  // No settlement source: PDC and pivots are withheld, never guessed.
  assert.equal(price.pdc, undefined);
  assert.equal(price.pp, undefined);
  // The Monday-to-entry week windows were not loaded, so the week levels are reported missing;
  // the last completed 1H/4H buckets are likewise not in this fixture's bars.
  assert.deepEqual(missingCandleLevels(levels), ["week_high", "week_low", "h1_high", "h1_low", "h4_high", "h4_low"]);
});

test("mixed timeframes, unsupported symbols and empty windows draw nothing", () => {
  const trade = { symbol: "MES", entry_time: "2026-11-12T15:00:00Z" };
  const prior = flat("2026-11-10T23:00:00Z", "2026-11-11T22:00:00Z", 7600);
  assert.equal(tradeLevels(trade, { candles: prior, baseTimeframe: "1m" }, { candles: [], baseTimeframe: "5m" }), null);
  assert.equal(tradeLevels({ ...trade, symbol: "ES" }, { candles: prior, baseTimeframe: "1m" }, null), null);
  assert.equal(tradeLevels(trade, { candles: [], baseTimeframe: "1m" }, null), null);
});

// PS-3: planning-session levels on trade charts.

const lvl = (id: string, price: number, label: string) => createPlannedLevel({ id, price, symbol: "MES", label })!;
const plan = (over: Partial<PlanningSession> = {}): PlanningSession => ({
  id: "p1", user_id: "owner", session_date: "2026-11-12", symbol: "MES", name: "Pre-market", preset: "pre_market",
  anchor_time_utc: "2026-11-12T14:30:00Z", created_at: "2026-11-12T13:00:00Z", updated_at: "2026-11-12T16:00:00Z",
  observations: "", watch_playbook_ids: [], levels: [lvl("a", 7610, "Shelf"), lvl("c", 7580, "Late add")],
  // Each revision holds the levels its edit replaced: [Shelf] until 14:00, [Shelf, Old] until 16:00, then [Shelf, Late add].
  revisions: [
    { id: "r1", saved_at: "2026-11-12T14:00:00Z", after_the_fact: false, observations: "", watch_playbook_ids: [], levels: [lvl("a", 7610, "Shelf")] },
    { id: "r2", saved_at: "2026-11-12T16:00:00Z", after_the_fact: true, observations: "", watch_playbook_ids: [], levels: [lvl("a", 7610, "Shelf"), lvl("b", 7590.25, "Old")] },
  ],
  ...over,
});
const entry = { symbol: "MES", entry_time: "2026-11-12T15:00:00Z" };

test("PS-3: plan levels are read as they stood at entry, never from a later edit (B-14)", () => {
  assert.deepEqual(planLevelsAsOf(plan(), Date.parse(entry.entry_time)).map((level) => level.label), ["Shelf", "Old"]);
  assert.deepEqual(planLevelsAsOf(plan(), Date.parse("2026-11-12T13:30:00Z")).map((level) => level.label), ["Shelf"]);
  assert.deepEqual(planLevelsAsOf(plan(), Date.parse("2026-11-12T17:00:00Z")).map((level) => level.label), ["Shelf", "Late add"]);
  assert.deepEqual(planLevelsAsOf(plan(), Date.parse("2026-11-12T12:00:00Z")), []);
});

test("PS-3: only same-instrument, same-session, live plans with a symbol are drawn (OD-15)", () => {
  assert.equal(plannedLineSources([plan()], entry).length, 2);
  assert.equal(plannedLineSources([plan({ symbol: "MNQ" })], entry).length, 0);
  assert.equal(plannedLineSources([plan({ symbol: undefined })], entry).length, 0);
  assert.equal(plannedLineSources([plan({ session_date: "2026-11-11" })], entry).length, 0);
  assert.equal(plannedLineSources([plan({ archived: true })], entry).length, 0);
});

test("PS-3: a planned level at a computed tick shares its pill and is coloured by side of price", () => {
  const computed = nov12.filter((level) => level.key === "rth_open"); // 7612
  const planned = plannedLineSources([plan({ levels: [lvl("x", 7612, "Plan open")], revisions: [] })], entry);
  const lines = levelLines([...computed, ...planned, ...plannedLineSources([plan({ id: "p2", levels: [lvl("y", 7630, "Supply")], revisions: [] })], entry)], 7600, "MES");
  assert.equal(lines.find((line) => line.price === 7612)?.label, "7612.00 RTH open / Plan open");
  assert.equal(lines.find((line) => line.price === 7630)?.role, "resistance");
  assert.equal(lines.find((line) => line.price === 7630)?.startAt, null);
});

test("PS-3: the plans store keeps a known symbol and drops an unknown one", () => {
  assert.equal(sanitizePlanningSession({ ...plan(), symbol: "mnq" })?.symbol, "MNQ");
  assert.equal(sanitizePlanningSession({ ...plan(), symbol: "BTC" })?.symbol, undefined);
  assert.equal("symbol" in sanitizePlanningSession({ ...plan(), symbol: undefined })!, false);
});

test("PS-3 regression for #158: a plan saved from the sheet carries its instrument and the owner id, so it draws", () => {
  const saved = newPlanningSession({
    id: "p9", session_date: "2026-11-12", symbol: "mes", name: "Pre-market", preset: "pre_market",
    anchor_time_utc: "2026-11-12T14:30:00Z", observations: "", bias: null, watch_playbook_ids: [],
    levels: [lvl("s", 7610, "Shelf")], now: "2026-11-12T13:00:00Z",
  });
  assert.equal(saved.symbol, "MES");
  assert.equal(saved.user_id, "demo-owner");
  assert.equal(plannedLineSources([saved], entry).length, 1);
});

test("levelColorSlot: colour carries role, ADR reads its name, settlement leaves grey (owner grammar, 2026-12-02)", () => {
  assert.equal(levelColorSlot("resistance", "PDH"), "resistance");
  assert.equal(levelColorSlot("resistance", "Settlement"), "resistance", "the role stands over the name");
  assert.equal(levelColorSlot("support", "PDL"), "support");
  assert.equal(levelColorSlot("support", "ONL"), "support");
  assert.equal(levelColorSlot("neutral", "PDC"), "settlement", "PDC is the settlement fallback: turquoise");
  assert.equal(levelColorSlot("neutral", "PDC (proxy)"), "settlement", "the proxy reads the same");
  assert.equal(levelColorSlot("neutral", "Settlement"), "settlement");
  assert.equal(levelColorSlot("neutral", "3 PM Close"), "settlement");
  assert.equal(levelColorSlot("neutral", "PP"), "neutral", "the pivot stays grey");
  assert.equal(levelColorSlot("neutral", "POC"), "neutral", "the POC stays grey");
  assert.equal(levelColorSlot("adr", "ADR High"), "resistance");
  assert.equal(levelColorSlot("adr", "ADR inner high"), "resistance");
  assert.equal(levelColorSlot("adr", "ADR Low"), "support");
  assert.equal(levelColorSlot("adr", "ADR inner low"), "support");
  assert.equal(levelColorSlot("adr", "PDH / ADR High"), "resistance", "a merged name still reads");
  assert.equal(levelColorSlot("adr", "ADR"), "neutral", "a name that reads neither way is not guessed");
  assert.equal(levelColorSlot("adr", "ADR High / ADR Low"), "neutral", "both ways is a guess too far");
});

// W23-C: client-chart 14-session ADR history loading (LV-04, OD-35).

function rangedSession(from: number, to: number, low: number, high: number): LevelCandles {
  const mid = (low + high) / 2;
  const candles: Candle[] = Array.from(
    { length: (to - from) / minute },
    (_, i) => ({ time: from + i * minute, open: mid, high: mid, low: mid, close: mid, volume: 1 }),
  );
  candles[0] = { ...candles[0], low };
  candles[1] = { ...candles[1], high };
  return { candles, baseTimeframe: "1m" };
}

test("adrHistorySessionWindows returns 14 regular sessions, most recent first, matching equityIndexSessionBounds", () => {
  const sessionDate = "2026-11-19";
  const windows = adrHistorySessionWindows(sessionDate);
  assert.equal(windows.length, 14);
  assert.equal(windows[0].sessionDate, previousRegularSessionDate(sessionDate));
  assert.deepEqual(windows.map((w) => w.sessionDate), adrHistoryDates(sessionDate));
  for (const w of windows) {
    const bounds = equityIndexSessionBounds(w.sessionDate);
    assert.deepEqual({ from: w.from, to: w.to }, { from: bounds.open, to: bounds.close });
  }
  // Across the November DST change (Mon Nov 2 -> prior regular session is Fri Oct 30).
  const dstWindows = adrHistorySessionWindows("2026-11-02");
  assert.equal(dstWindows.length, 14);
  assert.equal(dstWindows[0].sessionDate, "2026-10-30");
  assert.equal(dstWindows[0].from, equityIndexSessionBounds("2026-10-30").open);
  assert.equal(dstWindows[0].to, equityIndexSessionBounds("2026-10-30").close);
});

test("tradeLevelReport resolves all four ADR bands when all 14 history sessions are complete", () => {
  const trade = { symbol: "MES", entry_time: "2026-11-19T15:00:00Z" };
  const windows = tradeLevelWindows(trade.entry_time);
  const historyWindows = adrHistorySessionWindows(windows.sessionDate);
  // Session i has range 40 + 2*i points (40, 42, ..., 66) -> average range = 53 points.
  const history = historyWindows.map((w, i) => rangedSession(w.from, w.to, 7400 - i, 7440 + i));
  const avgRange = historyWindows.reduce((sum, _, i) => sum + (40 + 2 * i), 0) / historyWindows.length;
  const prior = history[0];
  const earlierWeek = windows.earlierWeek.map((w) => history[historyWindows.findIndex((h) => h.sessionDate === w.sessionDate)]);
  const globexOpen = 7420;
  const today: LevelCandles = {
    candles: flat(new Date(windows.today!.from).toISOString(), new Date(windows.today!.to).toISOString(), globexOpen),
    baseTimeframe: "1m",
  };
  const report = tradeLevelReport(trade, prior, today, earlierWeek, history)!;
  const expected = computeAdrBands(globexOpen, avgRange, "MES");
  for (const band of expected) {
    const actual = report.levels.find((level) => level.key === band.key);
    assert.ok(actual, `expected ${band.key} to resolve`);
    assert.equal(actual.price, band.price);
    assert.equal(actual.price_ticks, band.price_ticks);
  }
  assert.deepEqual(report.withheld, ["pdc", "pp", "r1", "s1", "r2", "s2"].map((key) => ({
    key, reason: "no-settlement", window: "prior session", missingBars: 0,
  })));
  // tradeLevels forwards adrHistory as well.
  const levels = tradeLevels(trade, prior, today, earlierWeek, history)!;
  assert.deepEqual(
    levels.filter((level) => level.key.startsWith("adr_")).map((level) => [level.key, level.price]),
    expected.map((band) => [band.key, band.price]),
  );
});

test("tradeLevelReport withholds ADR bands with reason gaps or no-bars when history is incomplete or empty", () => {
  const trade = { symbol: "MES", entry_time: "2026-11-19T15:00:00Z" };
  const windows = tradeLevelWindows(trade.entry_time);
  const historyWindows = adrHistorySessionWindows(windows.sessionDate);
  const fullHistory = historyWindows.map((w) => rangedSession(w.from, w.to, 7380, 7420));
  const prior = fullHistory[0];
  const today: LevelCandles = {
    candles: flat(new Date(windows.today!.from).toISOString(), new Date(windows.today!.to).toISOString(), 7400),
    baseTimeframe: "1m",
  };

  // One session missing entirely (null).
  const withMissing = fullHistory.map((day, i) => (i === 5 ? null : day));
  const missingReport = tradeLevelReport(trade, prior, today, undefined, withMissing)!;
  assert.equal(missingReport.levels.filter((level) => level.key.startsWith("adr_")).length, 0);
  const missingAdr = missingReport.withheld.filter((item) => item.key.startsWith("adr_"));
  assert.deepEqual(missingAdr.map((item) => [item.key, item.reason, item.window, item.missingBars]), [
    ["adr_high", "gaps", "prior 14 sessions", 1380],
    ["adr_low", "gaps", "prior 14 sessions", 1380],
    ["adr_inner_high", "gaps", "prior 14 sessions", 1380],
    ["adr_inner_low", "gaps", "prior 14 sessions", 1380],
  ]);

  // One session with a single missing bar (gap).
  const withGap = fullHistory.map((day, i) => (i === 7 ? { ...day, candles: day.candles.slice(1) } : day));
  const gapReport = tradeLevelReport(trade, prior, today, undefined, withGap)!;
  assert.equal(gapReport.levels.filter((level) => level.key.startsWith("adr_")).length, 0);
  const gapAdr = gapReport.withheld.filter((item) => item.key.startsWith("adr_"));
  assert.deepEqual(gapAdr.map((item) => [item.key, item.reason, item.window, item.missingBars]), [
    ["adr_high", "gaps", "prior 14 sessions", 1],
    ["adr_low", "gaps", "prior 14 sessions", 1],
    ["adr_inner_high", "gaps", "prior 14 sessions", 1],
    ["adr_inner_low", "gaps", "prior 14 sessions", 1],
  ]);

  // A history session on another timeframe (5m while prior is 1m) is dropped; PDH/PDL still compute.
  const mixedHistory = fullHistory.map((day, i) => (
    i === 4 ? { candles: day.candles.filter((_, idx) => idx % 5 === 0), baseTimeframe: "5m" as const } : day
  ));
  const mixedReport = tradeLevelReport(trade, prior, today, undefined, mixedHistory)!;
  assert.ok(mixedReport.levels.some((level) => level.key === "pdh_globex"));
  assert.ok(mixedReport.levels.some((level) => level.key === "pdl_globex"));
  assert.equal(mixedReport.levels.filter((level) => level.key.startsWith("adr_")).length, 0);
  assert.ok(mixedReport.withheld.filter((item) => item.key.startsWith("adr_")).every(
    (item) => item.reason === "gaps" && item.window === "prior 14 sessions" && item.missingBars === 1380,
  ));

  // No history bars exist at all -> reason "no-bars".
  const emptyReport = tradeLevelReport(trade, { candles: [], baseTimeframe: "1m" }, null, undefined, [])!;
  assert.equal(emptyReport.levels.filter((level) => level.key.startsWith("adr_")).length, 0);
  const emptyAdr = emptyReport.withheld.filter((item) => item.key.startsWith("adr_"));
  assert.deepEqual(emptyAdr.map((item) => [item.key, item.reason, item.window, item.missingBars]), [
    ["adr_high", "no-bars", "prior 14 sessions", 14 * 1380],
    ["adr_low", "no-bars", "prior 14 sessions", 14 * 1380],
    ["adr_inner_high", "no-bars", "prior 14 sessions", 14 * 1380],
    ["adr_inner_low", "no-bars", "prior 14 sessions", 14 * 1380],
  ]);
});

test("tradeLevelReport deduplicates overlapping history bars without corrupting prior-day levels (first copy wins)", () => {
  const trade = { symbol: "MES", entry_time: "2026-11-19T15:00:00Z" };
  const windows = tradeLevelWindows(trade.entry_time);
  const historyWindows = adrHistorySessionWindows(windows.sessionDate);
  const history = historyWindows.map((w) => rangedSession(w.from, w.to, 7380, 7420));
  // Prior session carries distinct extremes; history[0] overlaps the same timestamps verbatim (and with a conflicting high).
  const prior = rangedSession(windows.prior.from, windows.prior.to, 7370, 7430);
  const today: LevelCandles = {
    candles: flat(new Date(windows.today!.from).toISOString(), new Date(windows.today!.to).toISOString(), 7400),
    baseTimeframe: "1m",
  };
  const report = tradeLevelReport(trade, prior, today, undefined, history)!;
  const byKey = Object.fromEntries(report.levels.map((level) => [level.key, level.price]));
  // Prior copy wins over the overlapping history[0] bars, and no duplicate timestamp corrupts the index.
  assert.equal(byKey.pdh_globex, 7430);
  assert.equal(byKey.pdl_globex, 7370);
  assert.ok(byKey.adr_high !== undefined && byKey.adr_low !== undefined);
  assert.equal(report.withheld.filter((item) => item.key.startsWith("adr_")).length, 0);
});

// LV-02 on the client path (Wave 24 Lane C): the same settlement the agent resolves, so PDC and
// the floor pivots resolve in the chart too. The docs/12 worked example of
// agent-levels-settlement.test.ts, driven through the client report.
const SETTLEMENT_KEYS = ["pdc", "pp", "r1", "s1", "r2", "s2"] as const;

function settlementFixture(priorGap = false) {
  const sessionDate = "2026-11-12";
  const priorDate = previousRegularSessionDate(sessionDate);
  const priorBounds = equityIndexSessionBounds(priorDate);
  const todayBounds = equityIndexSessionBounds(sessionDate);
  const entryMs = todayBounds.rthOpen + minute;
  const iso = (ms: number) => new Date(ms).toISOString();
  let priorBars = flat(iso(priorBounds.open), iso(priorBounds.close), 7600);
  const setBar = (bars: Candle[], time: number, bar: Partial<Candle>) =>
    bars.map((item) => (item.time === time ? { ...item, ...bar } : item));
  priorBars = setBar(priorBars, priorBounds.open + 60 * minute, { high: 7671.5 });
  priorBars = setBar(priorBars, priorBounds.open + 120 * minute, { low: 7547.5 });
  if (priorGap) priorBars = priorBars.filter((bar) => bar.time !== priorBounds.open + 180 * minute);
  const quote = {
    symbol: "MES" as const, sessionDate: priorDate, availableAt: priorBounds.close,
    price: 7640.5, source: "Yahoo 1d close", isProxy: false,
  };
  return {
    trade: { symbol: "MES", entry_time: iso(entryMs) },
    prior: { candles: priorBars, baseTimeframe: "1m" as const },
    today: { candles: flat(iso(todayBounds.open), iso(entryMs), 7600), baseTimeframe: "1m" as const },
    quote,
  };
}

test("client settlement parity: the supplied quote resolves PDC and all five floor pivots", () => {
  const { trade, prior, today, quote } = settlementFixture();
  const report = tradeLevelReport(trade, prior, today, undefined, undefined, quote)!;
  const price = Object.fromEntries(report.levels.map((level) => [level.key, level.price]));
  assert.equal(price.pdc, 7640.5);
  assert.equal(price.pp, 7619.75);
  assert.equal(price.r1, 7692.25);
  assert.equal(price.s1, 7568.25);
  assert.equal(price.r2, 7743.75);
  assert.equal(price.s2, 7495.75);
  assert.equal(report.withheld.filter((item) => (SETTLEMENT_KEYS as readonly string[]).includes(item.key)).length, 0);
});

test("client settlement parity: no quote withholds all six levels by name, never a guessed PDC", () => {
  const { trade, prior, today } = settlementFixture();
  const report = tradeLevelReport(trade, prior, today)!;
  const keys = report.levels.map((level) => level.key);
  for (const key of SETTLEMENT_KEYS) assert.ok(!keys.includes(key), `${key} must not compute without a quote`);
  const withheld = report.withheld.filter((item) => (SETTLEMENT_KEYS as readonly string[]).includes(item.key));
  assert.deepEqual(withheld, SETTLEMENT_KEYS.map((key) => ({
    key, reason: "no-settlement", window: "prior session", missingBars: 0,
  })));
});

test("client settlement parity: a gappy prior window still gives PDC but withholds the pivots as gaps", () => {
  const { trade, prior, today, quote } = settlementFixture(true);
  const report = tradeLevelReport(trade, prior, today, undefined, undefined, quote)!;
  assert.equal(report.levels.find((level) => level.key === "pdc")?.price, 7640.5);
  const pivots = report.withheld.filter((item) => ["pp", "r1", "s1", "r2", "s2"].includes(item.key));
  assert.deepEqual(pivots.map((item) => [item.key, item.reason]), [
    ["pp", "gaps"], ["r1", "gaps"], ["s1", "gaps"], ["r2", "gaps"], ["s2", "gaps"],
  ]);
});

test("1H/4H levels paint by side of price and start at the bar that formed them", () => {
  const lines = levelLines([
    { key: "h4_high", type: "h4_high", label: "4H high", price: 6010, price_ticks: 24040, formed_at: "2026-11-12T12:10:00.000Z" },
    { key: "h1_low", type: "h1_low", label: "1H low", price: 5990, price_ticks: 23960, formed_at: "2026-11-12T14:20:00.000Z" },
  ], 6000, "MES");
  assert.equal(lines[0].role, "resistance");
  assert.equal(lines[0].label, "6010.00 4H high");
  assert.equal(lines[0].startAt, Date.parse("2026-11-12T12:10:00.000Z"));
  assert.equal(lines[1].role, "support");
  assert.equal(lines[1].startAt, Date.parse("2026-11-12T14:20:00.000Z"));
});
