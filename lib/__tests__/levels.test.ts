import test from "node:test";
import assert from "node:assert/strict";
import { adrHistoryDates, calculateAdrValue, canonicalLevelKey, computeLevelsFromInputs, extractSessionInputsFromCandles } from "../levels.ts";
import { equityIndexSessionBounds } from "../session.ts";
import type { Candle } from "../trades.ts";
import fixture from "../../fixtures/levelsets/MES-2026-11-12.json" with { type: "json" };
import adrL01Fixture from "../../fixtures/adr_l01_canonical.json" with { type: "json" };

const minute = 60_000;
const mesSource = { provider: "yahoo_finance", providerSymbol: "MES=F" } as const;
const bar = (time: number, price = 6000): Candle => ({
  time, open: price, high: price, low: price, close: price, volume: 10,
});
const bars = (from: string, to: string) => Array.from(
  { length: (Date.parse(to) - Date.parse(from)) / minute },
  (_, i) => bar(Date.parse(from) + i * minute),
);
const byKey = (levels: ReturnType<typeof computeLevelsFromInputs>) =>
  Object.fromEntries(levels.map((level) => [level.key, level]));

test("LV-1 matches the November 12 markup, using raw PP in the derived pivot formulas", () => {
  const levels = computeLevelsFromInputs({
    symbol: fixture.symbol, sessionDate: fixture.session_date, inputs: fixture.inputs,
  });
  const expected = {
    pdh_globex: 7671.5, pdl_globex: 7547.5, pdc: 7640.5, rth_open: 7612, pdh_rth: 7671.5,
    pdl_rth: 7593, rth_close: 7642.75, globex_open: 7616.5, onh: 7628.75, onl: 7572.5,
    pp: 7619.75, r1: 7692.25, s1: 7568.25, r2: 7743.75, s2: 7495.75,
    // Legacy Nov 12 fixture only stores ADR14 value + retired 0.33 inner_multiplier (no history/ADR7);
    // under Canon L-01, inner bands require ADR7 rather than fabricating 0.33 * ADR14/2.
    adr_high: 7687.25, adr_low: 7545.75,
  };
  assert.deepEqual(Object.fromEntries(levels.map(({ key, price }) => [key, price])), expected);
  for (const row of fixture.levels) {
    // The fixture predates the scope-explicit keys; canonicalize its legacy keys to check prices.
    const key = canonicalLevelKey(row.key);
    if (key && key in expected) assert.equal(byKey(levels)[key].price, row.price);
  }
  for (const level of levels) assert.equal(level.price_ticks, level.price / 0.25);
  assert.equal(byKey(levels).onl.formed_at, fixture.inputs.overnight.onl_at);
  // known_at (docs/42): prior-session values are knowable at their window's close, opens at
  // their bar, ADR at the Globex open; settlement/pivots/overnight extremes without a stated
  // availability instant stay can't-tell rather than guessed.
  assert.equal(byKey(levels).pdh_globex.known_at, "2026-11-11T22:00:00.000Z");
  assert.equal(byKey(levels).pdh_rth.known_at, "2026-11-11T21:00:00.000Z");
  assert.equal(byKey(levels).globex_open.known_at, "2026-11-11T23:00:00.000Z");
  assert.equal(byKey(levels).adr_high.known_at, "2026-11-11T23:00:00.000Z");
  assert.equal(byKey(levels).pdc.known_at, undefined);
  assert.equal(byKey(levels).pp.known_at, undefined);
  assert.equal(byKey(levels).onh.known_at, undefined);
});

test("An unsourced settlement cannot supply PDC or pivots even with complete range inputs", () => {
  for (const provenance of [undefined, { source: " ", isProxy: false }]) {
    const levels = byKey(computeLevelsFromInputs({
      symbol: fixture.symbol, sessionDate: fixture.session_date,
      inputs: { ...fixture.inputs, prior_session: { ...fixture.inputs.prior_session, settle_provenance: provenance } },
    }));
    assert.equal(levels.pdh_globex.price, 7671.5);
    assert.equal(levels.pdl_globex.price, 7547.5);
    for (const key of ["pdc", "pp", "r1", "s1", "r2", "s2"]) assert.equal(levels[key], undefined, key);
  }
});

test("ADR 7 and 14 select completed sessions by date, with no current-session or future range", () => {
  const dates = [
    "2026-10-23", "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-11-02",
    "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11",
  ];
  const history = dates.map((session_date, index) => ({ session_date, high: 6100 + index, low: 6000 }));
  const today = { session_date: "2026-11-12", high: 6500, low: 6000 };
  const shuffled = [today, ...history.toReversed(), { ...today, session_date: "2026-11-13" }];
  assert.equal(calculateAdrValue(shuffled, "2026-11-12", 7), 110);
  assert.equal(calculateAdrValue(shuffled, "2026-11-12", 14), 106.5);
  assert.equal(calculateAdrValue(shuffled, "2026-11-13", 7), (500 + 108 + 109 + 110 + 111 + 112 + 113) / 7);
  assert.equal(calculateAdrValue(history.slice(0, -1), "2026-11-12", 14), null);
  assert.equal(calculateAdrValue(history.filter(({ session_date }) => session_date !== "2026-11-10"), "2026-11-12", 7), null);
  assert.equal(calculateAdrValue([...history, history.at(-1)!], "2026-11-12", 7), null);

  const levels = byKey(computeLevelsFromInputs({
    symbol: "MES", sessionDate: "2026-11-12",
    inputs: { ...fixture.inputs, adr: { history: shuffled, length: 7 } },
  }));
  assert.equal(levels.adr_high.price, 7671.5);
  assert.equal(levels.adr_low.price, 7561.5);
});

test("LV-1 preserves the candle series and labels a dated daily close as a settlement proxy", () => {
  const open = Date.parse("2026-11-11T23:00Z");
  const settlement = {
    symbol: "MES", sessionDate: "2026-11-11", availableAt: open - minute, price: 7640.5,
    source: "Yahoo MES=F 1d close", isProxy: true,
  } as const;
  const options = {
    ...mesSource, symbol: "MES", timeframe: "1m", sessionDate: "2026-11-12",
    asOf: open + minute, candles: [bar(open, 7616.5)], settlement,
  } as const;
  const snapshot = extractSessionInputsFromCandles(options);
  assert.equal(snapshot.provider, mesSource.provider);
  assert.equal(snapshot.providerSymbol, mesSource.providerSymbol);
  assert.equal(snapshot.calcVersion, "levels-v1");
  assert.equal(snapshot.timeframe, "1m");
  assert.equal(snapshot.asOf, open + minute);
  assert.equal(snapshot.coverage.overnight.from, open);
  assert.equal(snapshot.coverage.overnight.to, open + minute);
  assert.deepEqual(snapshot.inputs.prior_session.settle_provenance, {
    source: settlement.source, isProxy: true,
  });
  const pdc = byKey(computeLevelsFromInputs(snapshot)).pdc;
  assert.equal(pdc.label, "PDC (proxy)");
  assert.equal(pdc.formula, "Settlement proxy 2026-11-11");
  assert.equal(pdc.price, 7640.5);
  assert.equal(pdc.formed_at, "2026-11-11T22:59:00.000Z");

  const earlier = extractSessionInputsFromCandles({ ...options, asOf: settlement.availableAt - 1 });
  assert.equal(earlier.inputs.prior_session.settle_provenance, undefined);
  assert.equal(byKey(computeLevelsFromInputs(earlier)).pdc, undefined);
  const verified = extractSessionInputsFromCandles({
    ...options, settlement: { ...settlement, source: "CME settlement", isProxy: false },
  });
  assert.equal(byKey(computeLevelsFromInputs(verified)).pdc.label, "PDC");
  const otherContract = extractSessionInputsFromCandles({ ...options, settlement: { ...settlement, symbol: "MNQ" } });
  assert.equal(byKey(computeLevelsFromInputs(otherContract)).pdc, undefined);
  assert.throws(() => extractSessionInputsFromCandles({ ...options, providerSymbol: "ES=F" }), /MES=F/);
});

for (const { sessionDate, previousDate, priorOpen, priorClose, globexOpen, rthOpen } of [
  {
    sessionDate: "2026-03-09", previousDate: "2026-03-06", priorOpen: "2026-03-05T23:00Z",
    priorClose: "2026-03-06T22:00Z", globexOpen: "2026-03-08T22:00Z", rthOpen: "2026-03-09T13:30Z",
  },
  {
    sessionDate: "2026-11-02", previousDate: "2026-10-30", priorOpen: "2026-10-29T22:00Z",
    priorClose: "2026-10-30T21:00Z", globexOpen: "2026-11-01T23:00Z", rthOpen: "2026-11-02T14:30Z",
  },
]) {
  test(`Monday ${sessionDate} reads Friday and Sunday Globex across the DST change`, () => {
    const prior = bars(priorOpen, priorClose);
    prior[2] = bar(prior[2].time, 6101);
    const overnight = bars(globexOpen, rthOpen);
    overnight[0] = bar(overnight[0].time, 6005.1);
    overnight[3] = bar(overnight[3].time, 5975);
    const asOf = Date.parse(globexOpen) + 5 * minute + 20_000;
    const snapshot = extractSessionInputsFromCandles({
      provider: "yahoo_finance", providerSymbol: "MNQ=F", symbol: "MNQ", timeframe: "1m", sessionDate, asOf,
      candles: [...overnight, ...prior, bar(Date.parse(priorClose), 9999), bar(asOf - 20_000, 8000)].reverse(),
      settlement: {
        symbol: "MNQ", sessionDate: previousDate, availableAt: Date.parse(priorClose), price: 6001.25,
        source: "CME settlement", isProxy: false,
      },
    });
    const levels = byKey(computeLevelsFromInputs(snapshot));
    assert.equal(snapshot.inputs.prior_session.session_date, previousDate);
    assert.equal(snapshot.coverage.previous.presentBars, 1380);
    assert.equal(snapshot.coverage.overnight.presentBars, 5);
    assert.equal(levels.pdh_globex.price, 6101);
    assert.equal(levels.pdh_globex.formed_at, new Date(prior[2].time).toISOString());
    assert.equal(levels.pdc.price, 6001.25);
    assert.equal(levels.globex_open.price, 6005);
    assert.equal(levels.rth_open.price, 6000);
    assert.equal(levels.onh.price, 6005);
    assert.equal(levels.onl.formed_at, new Date(overnight[3].time).toISOString());
    assert.equal(levels.onl.known_at, new Date(overnight[3].time + minute).toISOString(), "extreme knowable at its bar's close");
    assert.equal(levels.pdh_globex.known_at, new Date(Date.parse(priorClose)).toISOString());
    assert.equal(levels.pp.known_at, new Date(Date.parse(priorClose)).toISOString(), "pivots at max(prior close, settlement availability)");
    assert.equal(levels.week_high.price, 6005);
    assert.equal(levels.week_low.price, 5975);
  });
}

test("An exact final RTH minute supplies the close, with missing and misdated inputs withheld", () => {
  const finalRth = Date.parse("2026-11-11T20:59Z");
  const start = Date.parse("2026-11-11T23:00Z");
  const candles = [bar(finalRth - minute, 6200), bar(finalRth, 6100), bar(finalRth + minute, 6400),
    bar(Date.parse("2026-11-11T14:35Z"), 6005), bar(start + minute, 6005)];
  const options = {
    ...mesSource, symbol: "MES", timeframe: "1m", sessionDate: "2026-11-12", asOf: start + 2 * minute,
    settlement: { symbol: "MES", sessionDate: "2026-11-10", availableAt: finalRth, price: 6105, source: "CME settlement", isProxy: false },
    adr: { value: 120 },
  } as const;
  const snapshot = extractSessionInputsFromCandles({ ...options, candles });
  const levels = byKey(computeLevelsFromInputs(snapshot));
  assert.deepEqual(Object.keys(levels), ["rth_close"]);
  assert.equal(levels.rth_close.price, 6100);
  assert.equal(levels.rth_close.formed_at, "2026-11-11T21:00:00.000Z");
  assert.equal(snapshot.coverage.rth.complete, false);
  assert.equal(snapshot.coverage.overnight.complete, false);

  const missingClose = extractSessionInputsFromCandles({
    ...options, candles: candles.filter(({ time }) => time !== finalRth),
    settlement: { ...options.settlement, sessionDate: "2026-11-11", availableAt: options.asOf + minute },
  });
  assert.deepEqual(computeLevelsFromInputs(missingClose), []);
});

test("Weekly extremes exclude maintenance and use only complete session coverage to the cutoff", () => {
  const all = bars("2026-11-01T23:00Z", "2026-11-02T22:00Z");
  all[8] = bar(all[8].time, 5900);
  const tuesday = bars("2026-11-02T23:00Z", "2026-11-02T23:03Z");
  tuesday[1] = bar(tuesday[1].time, 6100);
  const options = {
    ...mesSource, symbol: "MES", timeframe: "1m", asOf: Date.parse("2026-11-02T23:03Z"), sessionDate: "2026-11-03",
  } as const;
  const candles = [...all, ...tuesday, bar(Date.parse("2026-11-02T22:20Z"), 9000)];
  const levels = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({ ...options, candles })));
  assert.equal(levels.week_low.price, 5900);
  assert.equal(levels.week_high.price, 6100);
  assert.equal(levels.week_high.formed_at, "2026-11-02T23:01:00.000Z");
  assert.equal(levels.week_high.known_at, "2026-11-02T23:02:00.000Z");

  const duplicate = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({
    ...options, candles: [...candles, all[8]],
  })));
  assert.equal(duplicate.week_low, undefined);
  assert.equal(duplicate.pdl_globex, undefined);
  assert.equal(duplicate.onh.price, 6100);
});

test("Hourly bars cannot supply RTH opens, RTH closes or overnight extremes across 09:30 ET", () => {
  const hour = 60 * minute;
  const prev = Date.parse("2026-11-10T23:00Z");
  const open = Date.parse("2026-11-11T23:00Z");
  const candles = Array.from({ length: 39 }, (_, i) => bar(prev + i * hour))
    .filter(({ time }) => time !== open - hour);
  const snapshot = extractSessionInputsFromCandles({
    ...mesSource, symbol: "MES", timeframe: "1h", asOf: Date.parse("2026-11-12T15:00Z"), sessionDate: "2026-11-12", candles,
  });
  const levels = byKey(computeLevelsFromInputs(snapshot));
  assert.equal(levels.pdh_globex.price, 6000);
  assert.equal(levels.globex_open.price, 6000);
  assert.equal(levels.rth_open, undefined);
  assert.equal(levels.rth_close, undefined);
  assert.equal(levels.onh, undefined);
  assert.equal(snapshot.coverage.overnight.complete, false);
});

test("LV-04: extract derives the ADR history from the candles themselves when no ADR input is injected", () => {
  const sessionDate = "2026-11-25";
  const today = equityIndexSessionBounds(sessionDate);
  const rangeBar = (time: number): Candle => ({ time, open: 6000, high: 6050, low: 5950, close: 6000, volume: 10 });
  const candles: Candle[] = [];
  for (const date of adrHistoryDates(sessionDate)) {
    const bounds = equityIndexSessionBounds(date);
    for (let time = bounds.open; time < bounds.close; time += minute) candles.push(rangeBar(time));
  }
  for (let time = today.open; time < today.open + 60 * minute; time += minute) candles.push(bar(time));
  const asOf = today.open + 60 * minute;
  const extracted = extractSessionInputsFromCandles({ symbol: "MES", ...mesSource, sessionDate, candles, timeframe: "1m", asOf });
  assert.equal(extracted.coverage.adr.complete, true);
  assert.equal(extracted.coverage.adr.sessionsComplete, 14);
  const levels = byKey(computeLevelsFromInputs({ symbol: "MES", sessionDate, inputs: extracted.inputs }));
  // Every history session ranged 100, so ADR is 100 and the bands sit at the 6000 Globex open \u00b1 50 (inner \u00b116.5).
  assert.equal(levels.adr_high.price, 6050);
  assert.equal(levels.adr_low.price, 5950);
  assert.equal(levels.adr_inner_high.price, 6050);
  assert.equal(levels.adr_inner_low.price, 5950);

  // One missing bar in one history session leaves the whole average uncomputed (OD-35), never estimated.
  const gapAt = equityIndexSessionBounds(adrHistoryDates(sessionDate)[6]).open + 100 * minute;
  const gappy = extractSessionInputsFromCandles({
    symbol: "MES", ...mesSource, sessionDate, candles: candles.filter((candle) => candle.time !== gapAt), timeframe: "1m", asOf,
  });
  assert.equal(gappy.coverage.adr.complete, false);
  assert.equal(gappy.coverage.adr.sessionsComplete, 13);
  const gappyLevels = byKey(computeLevelsFromInputs({ symbol: "MES", sessionDate, inputs: gappy.inputs }));
  for (const key of ["adr_high", "adr_low", "adr_inner_high", "adr_inner_low"]) assert.equal(gappyLevels[key], undefined, key);
});

test("prior-day extremes are scope-explicit: Globex and RTH print different prices under different keys", () => {
  const levels = byKey(computeLevelsFromInputs({
    symbol: "MES", sessionDate: "2026-11-12",
    inputs: {
      prior_session: { session_date: "2026-11-11", high: 7700, low: 7500 },
      prior_rth: { open: 7600, high: 7650, low: 7550, close_1500: 7625 },
    },
  }));
  assert.equal(levels.pdh_globex.price, 7700);
  assert.equal(levels.pdl_globex.price, 7500);
  assert.equal(levels.pdh_rth.price, 7650);
  assert.equal(levels.pdl_rth.price, 7550);
  assert.equal(levels.pdh_globex.label, "PDH Globex");
  assert.equal(levels.pdh_rth.label, "PDH RTH");
  assert.match(levels.pdh_globex.formula, /prior Globex session/);
  assert.match(levels.pdh_rth.formula, /prior RTH/);
  assert.equal(levels.pdh, undefined, "no bare pdh key is emitted");
  assert.equal(levels.rth_high, undefined, "the prior RTH extreme is pdh_rth now");
});

test("legacy level keys resolve to the scope they always meant, and only at input boundaries", () => {
  assert.equal(canonicalLevelKey("pdh"), "pdh_globex");
  assert.equal(canonicalLevelKey("pdl"), "pdl_globex");
  assert.equal(canonicalLevelKey("rth_high"), "pdh_rth");
  assert.equal(canonicalLevelKey("rth_low"), "pdl_rth");
  assert.equal(canonicalLevelKey("pdh_rth"), "pdh_rth");
  assert.equal(canonicalLevelKey("nope"), null);
});

test("Last completed 1H and 4H bars on the 17:00 CT grid supply levels, gaps withhold them", () => {
  // Session 2026-11-12 opens 2026-11-11T23:00Z (17:00 CT). At 15:30Z (09:30 CT) the last
  // completed 1H bucket is 14:00-15:00Z and the last completed 4H bucket is 11:00-15:00Z
  // (05:00-09:00 CT), both known at 15:00Z.
  const candles = bars("2026-11-12T11:00Z", "2026-11-12T15:30Z");
  const spike = candles.findIndex(({ time }) => time === Date.parse("2026-11-12T12:10Z"));
  candles[spike] = bar(candles[spike].time, 6100);
  const dip = candles.findIndex(({ time }) => time === Date.parse("2026-11-12T14:20Z"));
  candles[dip] = bar(candles[dip].time, 5900);
  const options = {
    ...mesSource, symbol: "MES", timeframe: "1m", sessionDate: "2026-11-12",
    asOf: Date.parse("2026-11-12T15:30Z"),
  } as const;
  const snapshot = extractSessionInputsFromCandles({ ...options, candles });
  const levels = byKey(computeLevelsFromInputs(snapshot));
  assert.equal(levels.h1_high.price, 6000, "1H high reads only the 14:00-15:00Z bucket");
  assert.equal(levels.h1_low.price, 5900);
  assert.equal(levels.h1_low.formed_at, "2026-11-12T14:20:00.000Z");
  assert.equal(levels.h1_low.known_at, "2026-11-12T15:00:00.000Z", "known at bucket close");
  assert.equal(levels.h4_high.price, 6100, "4H high includes the 12:10Z spike");
  assert.equal(levels.h4_low.price, 5900);
  assert.equal(levels.h4_high.known_at, "2026-11-12T15:00:00.000Z");
  assert.equal(snapshot.coverage.h1.complete, true);
  assert.equal(snapshot.coverage.h4.complete, true);

  const gapIn4hOnly = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({
    ...options, candles: candles.filter(({ time }) => time !== Date.parse("2026-11-12T12:30Z")),
  })));
  assert.equal(gapIn4hOnly.h1_low.price, 5900, "1H bucket still complete");
  assert.equal(gapIn4hOnly.h4_high, undefined, "4H bucket with a gap is withheld, never guessed");

  const gapIn1h = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({
    ...options, candles: candles.filter(({ time }) => time !== Date.parse("2026-11-12T14:30Z")),
  })));
  assert.equal(gapIn1h.h1_high, undefined);
  assert.equal(gapIn1h.h4_high, undefined);
});

test("Evening levels read the halt-truncated 4H bar and step over the halt hour, never over gaps", () => {
  // Session 2026-11-12 opens 2026-11-11T23:00Z (17:00 CT). At 23:30Z (17:30 CT) the last
  // completed 1H bar is the prior 21:00-22:00Z bar (15:00 CT; the 16:00 CT grid hour is the
  // halt, not a bar) and the last completed 4H bar is the 13:00 CT bucket trading
  // 19:00-22:00Z to the close, as Mech resample_4h_sun17 emits it. Both known at 22:00Z.
  const candles = [
    ...bars("2026-11-10T23:00Z", "2026-11-11T22:00Z"),
    ...bars("2026-11-11T23:00Z", "2026-11-11T23:30Z"),
  ];
  const spike = candles.findIndex(({ time }) => time === Date.parse("2026-11-11T20:10Z"));
  candles[spike] = bar(candles[spike].time, 6100);
  const dip = candles.findIndex(({ time }) => time === Date.parse("2026-11-11T21:20Z"));
  candles[dip] = bar(candles[dip].time, 5900);
  const options = {
    ...mesSource, symbol: "MES", timeframe: "1m", sessionDate: "2026-11-12",
    asOf: Date.parse("2026-11-11T23:30Z"),
  } as const;
  const snapshot = extractSessionInputsFromCandles({ ...options, candles });
  const levels = byKey(computeLevelsFromInputs(snapshot));
  assert.equal(levels.h1_high.price, 6000, "1H high reads the 15:00 CT bar, not the halt hour");
  assert.equal(levels.h1_low.price, 5900);
  assert.equal(levels.h1_low.known_at, "2026-11-11T22:00:00.000Z");
  assert.equal(levels.h4_high.price, 6100, "4H high includes the halt-truncated 13:00 CT bucket");
  assert.equal(levels.h4_low.price, 5900);
  assert.equal(levels.h4_high.known_at, "2026-11-11T22:00:00.000Z", "known at the 16:00 CT close");
  assert.equal(snapshot.coverage.h4.expectedBars, 180, "only the bucket's trading minutes are expected");

  // A gap inside the truncated bucket withholds the 4H level; it does not step back to the
  // earlier complete bucket and call that the last completed bar.
  const gappy = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({
    ...options, candles: candles.filter(({ time }) => time !== Date.parse("2026-11-11T20:30Z")),
  })));
  assert.equal(gappy.h4_high, undefined);
  assert.equal(gappy.h1_low.price, 5900, "1H bucket still complete");
});

test("Sunday evening levels step over the weekend to Friday's last bars", () => {
  // Session Mon 2026-11-16 opens Sun 2026-11-15T23:00Z (17:00 CT). At 23:30Z the last
  // completed 1H/4H bars are Friday's: 21:00-22:00Z and the 19:00-22:00Z trading part of
  // the 13:00 CT bucket, known at Friday's 22:00Z close.
  const candles = [
    ...bars("2026-11-12T23:00Z", "2026-11-13T22:00Z"),
    ...bars("2026-11-15T23:00Z", "2026-11-15T23:30Z"),
  ];
  const spike = candles.findIndex(({ time }) => time === Date.parse("2026-11-13T20:10Z"));
  candles[spike] = bar(candles[spike].time, 6100);
  const levels = byKey(computeLevelsFromInputs(extractSessionInputsFromCandles({
    ...mesSource, symbol: "MES", timeframe: "1m", sessionDate: "2026-11-16",
    asOf: Date.parse("2026-11-15T23:30Z"), candles,
  })));
  assert.equal(levels.h4_high.price, 6100);
  assert.equal(levels.h4_high.known_at, "2026-11-13T22:00:00.000Z");
  assert.equal(levels.h1_high.price, 6000);
  assert.equal(levels.h1_high.known_at, "2026-11-13T22:00:00.000Z");
});

test("Canon L-01: shared cross-repo ADR fixture parity (ADR7/2 inner, ADR14/2 outer, no 0.33)", () => {
  for (const c of adrL01Fixture.cases) {
    const priorLast = c.prior_14_sessions[c.prior_14_sessions.length - 1];
    const levels = byKey(computeLevelsFromInputs({
      symbol: "MES",
      sessionDate: c.session_date,
      inputs: {
        prior_session: { session_date: priorLast.session_date, high: priorLast.high, low: priorLast.low },
        overnight: { globex_open: c.globex_open },
        adr: { history: c.prior_14_sessions },
      },
    }));
    // JS snapToTick uses Math.round (half-up) while Python round() uses half-to-even;
    // on exact half-ticks (e.g. 2026-11-24 7380.625), JS = 7380.75 vs Python = 7380.50 (1 tick).
    for (const [k, fk] of [
      ["adr_high", "adr_high"],
      ["adr_low", "adr_low"],
      ["adr_inner_high", "adr_in_high"],
      ["adr_inner_low", "adr_in_low"],
    ] as const) {
      const diff = Math.abs((levels[k]?.price ?? NaN) - c.l01[fk]);
      assert.ok(diff <= 0.25, `${c.session_date} ${k}: got ${levels[k]?.price}, expected ${c.l01[fk]} (<=1 tick half-tie)`);
    }
    // Guard: never emit retired 0.33 * ADR14/2 as ADR inner
    assert.notEqual(levels.adr_inner_high?.price, c.legacy_033_forbidden.adr_in_high);
    assert.notEqual(levels.adr_inner_low?.price, c.legacy_033_forbidden.adr_in_low);
  }
  // Partial warmup (< 14 prior sessions) withholds ADR outer and inner
  const partial = adrL01Fixture.cases[0];
  const shortLevels = byKey(computeLevelsFromInputs({
    symbol: "MES",
    sessionDate: partial.session_date,
    inputs: {
      prior_session: { session_date: partial.prior_14_sessions[13].session_date, high: 6770.25, low: 6671.75 },
      overnight: { globex_open: partial.globex_open },
      adr: { history: partial.prior_14_sessions.slice(-10) },
    },
  }));
  assert.equal(shortLevels.adr_high, undefined);
  assert.equal(shortLevels.adr_inner_high, undefined);
});
