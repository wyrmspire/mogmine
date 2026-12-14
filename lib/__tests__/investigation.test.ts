import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseInvestigation,
  renderDecisionPictureSvg,
  summarizeInvestigation,
} from "../investigation.ts";

const raw = JSON.parse(
  readFileSync(new URL("../../fixtures/investigations/synthetic-long-reclaim.json", import.meta.url), "utf8"),
);

function parsed() {
  const result = parseInvestigation(structuredClone(raw));
  assert.ok(result.ok, result.ok ? "" : result.errors.join("; "));
  return result.value;
}

test("synthetic specimen parses as a structured investigation, beyond scalars", () => {
  const inv = parsed();
  assert.equal(inv.specimen_kind, "synthetic_dev");
  assert.equal(inv.journal_ref, null);
  // Premise is a sequence, lenses carry divergence intervals, contact
  // carries episodes, target discloses obstacles -- none of it scalar.
  assert.deepEqual(
    inv.results.premise.transitions.map((t) => t.to_state),
    ["entered", "expansion", "deterioration", "invalidated"],
  );
  assert.equal(inv.results.exit_lenses.kind, "moved_earlier");
  assert.equal(inv.results.exit_lenses.bar_delta, -6);
  assert.deepEqual(inv.results.exit_lenses.divergence, [
    { start_index: 19, end_index: 24, exited_lens: "statistical", still_in_lens: "structural" },
  ]);
  assert.equal(inv.results.level_contact[0].episodes[0].outcome, "accepted");
  assert.equal(inv.results.target.level_name, "PDH");
  assert.equal(inv.results.target.obstacles_in_path[0].name, "swing_high");
  // Settings and evidence are preserved with the result.
  assert.equal(inv.settings.exit_lenses.invalidation_basis, "close");
  assert.deepEqual(inv.settings.target.eligible_level_names, ["PDH", "week_high"]);
  assert.match(inv.evidence.producer.commit, /^[0-9a-f]{40}$/);
});

test("summary compares both lenses without declaring a better one", () => {
  const text = summarizeInvestigation(parsed()).join("\n");
  assert.match(text, /Structural lens exits bar 25/);
  assert.match(text, /Statistical lens exits bar 19/);
  assert.match(text, /Bars 19–24: statistical already out, structural still in/);
  assert.match(text, /Obstacle in path: swing_high at 7006/);
  assert.doesNotMatch(text, /better|winner|win rate/i);
});

test("decision picture paints only decision-time bars and levels", () => {
  const inv = parsed();
  assert.ok(inv.picture.bars.every((b) => Date.parse(b.known_at) <= inv.decision.at_ms));
  assert.ok(inv.observation.bars.every((b) => Date.parse(b.known_at) > inv.decision.at_ms));
  const svg = renderDecisionPictureSvg(inv);
  assert.match(svg, /MES 5m, decision 2026-06-15 09:30 CT/);
  assert.match(svg, /swing_high 7006/);
  assert.match(svg, /decision — nothing after this is painted/);
  // No after-entry excursion readout is painted (candles show the run).
  assert.doesNotMatch(svg, /MFE|MAE|giveback/i);
});

test("refuses a real-journal specimen", () => {
  const doc = structuredClone(raw);
  doc.journal_ref = "trade-123";
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((e) => e.includes("journal_ref")));
});

test("refuses future bars or levels leaking into the decision picture", () => {
  const doc = structuredClone(raw);
  doc.picture.bars.push(doc.observation.bars[0]);
  doc.picture.levels[0].known_at_ms = doc.decision.at_ms + 60_000;
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.filter((e) => e.includes("future leak")).length === 2);
});

test("refuses verdict fields and dropped settings", () => {
  const doc = structuredClone(raw);
  doc.results.exit_lenses.better_lens = "statistical";
  delete doc.settings.level_contact;
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((e) => e.includes("better_lens")));
  assert.ok(!result.ok && result.errors.some((e) => e.includes("settings.level_contact")));
});

// Astra harm 10 counterexamples: malformed clocks must refuse, the
// renderer must use the supplied side and omit an absent target.

test("refuses an invalid bar close time instead of NaN-passing it", () => {
  const doc = structuredClone(raw);
  doc.picture.bars[0].known_at = "not a time";
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((e) => e.includes("picture.bars[0].known_at")));
});

test("refuses a level with a missing or disagreeing time", () => {
  const missing = structuredClone(raw);
  delete missing.picture.levels[0].known_at_ms;
  delete missing.picture.levels[0].known_at;
  const r1 = parseInvestigation(missing);
  assert.equal(r1.ok, false);
  assert.ok(!r1.ok && r1.errors.some((e) => e.includes("picture.levels[0].known_at_ms")));

  const disagreeing = structuredClone(raw);
  disagreeing.picture.levels[0].known_at_ms += 60_000;
  const r2 = parseInvestigation(disagreeing);
  assert.equal(r2.ok, false);
  assert.ok(!r2.ok && r2.errors.some((e) => e.includes("disagree")));
});

test("refuses a bar opening after the decision with an earlier claimed close", () => {
  const doc = structuredClone(raw);
  const last = doc.picture.bars[doc.picture.bars.length - 1];
  last.open_at = new Date(doc.decision.at_ms + 60_000).toISOString();
  last.known_at = new Date(doc.decision.at_ms).toISOString();
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((e) => e.includes("opens at or after decision")));
});

test("refuses wrong bar duration, out-of-order bars, and cutoff straddles", () => {
  const duration = structuredClone(raw);
  duration.picture.bars[1].known_at =
    new Date(Date.parse(duration.picture.bars[1].known_at) + 60_000).toISOString();
  const r1 = parseInvestigation(duration);
  assert.equal(r1.ok, false);
  assert.ok(!r1.ok && r1.errors.some((e) => e.includes("duration")));

  const order = structuredClone(raw);
  [order.picture.bars[2], order.picture.bars[3]] =
    [order.picture.bars[3], order.picture.bars[2]];
  const r2 = parseInvestigation(order);
  assert.equal(r2.ok, false);
  assert.ok(!r2.ok && r2.errors.some((e) => e.includes("out of order")));

  const straddle = structuredClone(raw);
  straddle.observation.bars[0].open_at =
    new Date(straddle.decision.at_ms - 5 * 60_000).toISOString();
  straddle.observation.bars[0].known_at =
    new Date(straddle.decision.at_ms).toISOString();
  const r3 = parseInvestigation(straddle);
  assert.equal(r3.ok, false);
  assert.ok(!r3.ok && r3.errors.some((e) => e.includes("straddles the cutoff")));
});

test("refuses disagreeing decision clocks and non-finite result times", () => {
  const doc = structuredClone(raw);
  doc.decision.at = new Date(doc.decision.at_ms + 60_000).toISOString();
  doc.results.premise.transitions[0].known_at_ms = NaN;
  doc.results.exit_lenses.structural.exit.known_at_ms = Infinity;
  const result = parseInvestigation(doc);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((e) => e.includes("decision.at and decision.at_ms disagree")));
  assert.ok(!result.ok && result.errors.some((e) => e.includes("transitions[0].known_at_ms")));
  assert.ok(!result.ok && result.errors.some((e) => e.includes("structural.exit.known_at_ms")));
});

test("renderer uses the supplied side and omits an absent target", () => {
  const inv = parsed();
  inv.trade_shape.side = "short";
  inv.trade_shape.stop = inv.trade_shape.entry + 15;
  inv.results.target.price = null;
  const svg = renderDecisionPictureSvg(inv);
  assert.match(svg, /· short 7000 · stop 7015 · target can't tell/);
  assert.doesNotMatch(svg, /· long /);
  // No reward wash and no target priced at entry.
  assert.doesNotMatch(svg, /#2e5d43/);
  assert.doesNotMatch(svg, /target 7000/);
});
