import test from "node:test";
import assert from "node:assert/strict";
import { executeSkills } from "../strategy-lab/execute.ts";
import { recentCoverage } from "../strategy-lab/coverage.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import type { SourceBar } from "../strategy-lab/types.ts";

const MIN = 60_000;
const end = Date.parse("2026-11-24T20:00:00Z");
const bars: SourceBar[] = Array.from({ length: 30 }, (_, i) => ({
  time: end - (30 - i) * MIN, open: 6000, high: 6001, low: 5999, close: 6000, volume: 10,
}));

test("local coverage remains full when unrelated overnight history is absent", () => {
  const coverage = recentCoverage(buildBarSeries("MES", bars), end);
  assert.equal(coverage.present_bars, 30);
  assert.equal(coverage.missing_bars, 0);
  assert.equal(coverage.last_close_age_ms, 0);
  assert.match(coverage.notice, /neither full-session completeness nor research eligibility/);
});

test("gaps, duplicate/invalid bars and missing volume remain visible without filling", () => {
  const source: SourceBar[] = bars.slice(0, -1).map((b, i) => ({ ...b, volume: i === 0 ? 0 : b.volume }));
  source.push({ ...bars[1] }); // Duplicate timestamps are quarantined by the existing series builder.
  source[3] = { ...source[3], high: 0 };
  const coverage = recentCoverage(buildBarSeries("MES", source), end + 15_000);
  assert.equal(coverage.present_bars, 27);
  assert.equal(coverage.missing_bars, 3);
  assert.equal(coverage.bars_missing_volume, 1);
  assert.equal(coverage.last_close_age_ms, 75_000);
});

test("empty and off-grid windows do not claim closed minute-slot coverage", () => {
  const coverage = recentCoverage(buildBarSeries("MES", [{ ...bars[0], time: bars[0].time + 1 }]), end);
  assert.equal(coverage.present_bars, 0);
  assert.equal(coverage.latest_close, null);
  assert.equal(coverage.last_close_age_ms, null);
});

test("API execution attaches metadata and future bars cannot improve decision coverage", () => {
  const input = { skillRefs: ["sessionClock@1"], bars, at: new Date(end).toISOString() };
  const result = executeSkills(input);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.results[0].inputs.recent_coverage.present_bars, 30);
  assert.deepEqual(executeSkills({ ...input, bars: [...bars, { ...bars[0], time: end }] }), result);
});

test("feature and hindsight metadata use separate decision and exit clocks", () => {
  const entry = end - 10 * MIN;
  const result = executeSkills({ skillRefs: ["sessionClock@1", "forwardReturn@1"], bars,
    at: new Date(entry).toISOString(), trade: { entryMs: entry, exitMs: end, side: "long", stop: null, target: null } });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.results[0].inputs.recent_coverage.to, new Date(entry).toISOString());
  assert.equal(result.results[0].inputs.recent_coverage.present_bars, 20);
  assert.equal(result.results[1].inputs.recent_coverage.to, new Date(end).toISOString());
  assert.equal(result.results[1].inputs.recent_coverage.present_bars, 30);
});
