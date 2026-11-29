import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileURLToPath } from "node:url";
import { calculateExitEfficiency } from "../exit-efficiency.ts";
import { derivePlanVsActual } from "../plan-vs-actual.ts";
import { normalizeTrade } from "../trades.ts";

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
Object.assign(globalThis, { React: require("react") });
const jiti = createJiti(fileURLToPath(import.meta.url), {
  jsx: true,
  alias: { "@": fileURLToPath(new URL("../..", import.meta.url)) },
});

const {
  TradeDetailSecondaryDisclosure,
  buildSecondaryDisclosureSummary,
} = jiti("../../components/TradeDetailSecondaryDisclosure.tsx") as typeof import("../../components/TradeDetailSecondaryDisclosure.tsx");

const detailSource = readFileSync(join(process.cwd(), "components/TradeDetail.tsx"), "utf8");
const disclosureSource = readFileSync(join(process.cwd(), "components/TradeDetailSecondaryDisclosure.tsx"), "utf8");
const cssSource = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");

test("RM-E6 hierarchy: Level-1 essential facts stay outside the secondary disclosure", () => {
  const disclosureCallAt = detailSource.indexOf("<TradeDetailSecondaryDisclosure");
  const levelsCardAt = detailSource.indexOf('className="trade-levels-card specular-card"');
  const chartCardAt = detailSource.indexOf('className={`chart-card specular-card');
  const pitstopAt = detailSource.indexOf('className="mobile-pitstop"');

  assert.ok(chartCardAt > 0, "chart card exists");
  assert.ok(levelsCardAt > chartCardAt, "levels card follows chart card");
  assert.ok(disclosureCallAt > levelsCardAt, "secondary disclosure sits after Level-1 levels card content");
  assert.ok(pitstopAt > disclosureCallAt, "mobile Pit Stop follows the collapsed secondary disclosure");

  const level1Segment = detailSource.slice(chartCardAt, disclosureCallAt);
  assert.match(level1Segment, /<small>ENTRY<\/small>/);
  assert.match(level1Segment, /<small>EXIT<\/small>/);
  assert.match(level1Segment, /<TradeLevelEditor trade=\{trade\} field="stop_loss_price" \/>/);
  assert.match(level1Segment, /<small>RESULT R<\/small>/);
  assert.match(level1Segment, /<RStrip trade=\{trade\}/);
  assert.match(level1Segment, /<RiskLine trade=\{trade\}/);
  assert.match(level1Segment, /<StopFacts trade=\{trade\} rSize=\{rSize\} initialStopText=\{stopHistory\} \/>/);

  // Excursion & efficiency breakdown is extracted out of Level-1 .levels into Level-2 disclosure
  assert.doesNotMatch(level1Segment, /HEAT \(MAE\)|BEST \(MFE\)|EFFICIENCY/);
  assert.doesNotMatch(level1Segment, /<StopMovesEditor|<PlanVsActualSection/);
});

test("RM-E6 hierarchy: Level-2 secondary disclosure uses one collapsed <details> with >= 44px summary", () => {
  assert.match(disclosureSource, /<details className="trade-secondary-disclosure">/);
  assert.doesNotMatch(disclosureSource, /<details[^>]*\bopen\b/);
  assert.match(disclosureSource, /SUMMARY_STYLE:\s*CSSProperties\s*=\s*\{\s*minHeight:\s*44\s*\}/);
  assert.match(cssSource, /\.trade-secondary-disclosure\s*>\s*summary\s*\{[^}]*min-height:\s*44px/);
  assert.match(disclosureSource, /<StopMovesEditor/);
  assert.match(disclosureSource, /<PlanVsActualSection comparison=\{planVsActual\} \/>/);
  assert.match(disclosureSource, /HEAT \(MAE\)/);
  assert.match(disclosureSource, /BEST \(MFE\)/);
  assert.match(disclosureSource, /EFFICIENCY/);
});

test("RM-E6 summary builder: produces named counts and Shield-safe execution summary", () => {
  const rich = buildSecondaryDisclosureSummary({
    stopMovesCount: 2,
    partialsCount: 1,
    targetsCount: 2,
    hasPlan: true,
    planFidelity: "Executed to Plan",
    efficiencyPercent: 79,
    hasExcursions: true,
  });
  assert.equal(rich.title, "Execution evidence");
  assert.deepEqual(rich.parts, [
    "2 stop moves",
    "1 partial",
    "2 targets",
    "Executed to Plan",
    "Eff 79%",
  ]);
  assert.equal(rich.detailText, "2 stop moves · 1 partial · 2 targets · Executed to Plan · Eff 79%");
  assert.equal(rich.ariaLabel, "Execution evidence: 2 stop moves · 1 partial · 2 targets · Executed to Plan · Eff 79%");

  const empty = buildSecondaryDisclosureSummary({
    stopMovesCount: 0,
    partialsCount: 0,
    targetsCount: 0,
    hasPlan: false,
    efficiencyPercent: null,
    hasExcursions: false,
  });
  assert.equal(empty.detailText, "0 stop moves");

  assert.equal(rich.ariaLabel.includes("$"), false);
  assert.doesNotMatch(rich.ariaLabel, /\b\d+\s*(?:ct|contracts?|×)\b/i);
});

test("RM-E6 render: TradeDetailSecondaryDisclosure renders collapsed details, >=44px summary, and evidence", () => {
  const trade = normalizeTrade({
    id: "rm-e6-trade-1",
    symbol: "MES",
    direction: "LONG",
    quantity: 2,
    status: "closed",
    entry_time: "2026-11-20T14:30:00.000Z",
    exit_time: "2026-11-20T14:55:00.000Z",
    entry_price: 6000,
    exit_price: 6012,
    initial_stop_price: 5992,
    stop_loss_price: 6002,
    planned_target_price: 6012,
    stop_moves: [{ time: "2026-11-20T14:40:00.000Z", price: 6002 }],
    partial_targets: [{ key: "t1", price: 6006, qty: 1 }, { key: "t2", price: 6012, qty: 1 }],
    partial_exits: [{ time: "2026-11-20T14:42:00.000Z", price: 6006, qty: 1, reason: "target" }],
  });
  const mfe = 15;
  const mae = -3;
  const exitEff = calculateExitEfficiency(trade, mfe);
  const planVsActual = derivePlanVsActual(trade);

  const html = renderToStaticMarkup(
    createElement(TradeDetailSecondaryDisclosure, {
      trade,
      mae,
      mfe,
      exCoverage: "complete",
      exitEff,
      planVsActual,
      onStopMovesChange: () => undefined,
      partials: createElement("div", { "data-testid": "partials-slot" }, "Partials slot"),
    }),
  );

  assert.match(html, /^<details class="trade-secondary-disclosure">/);
  assert.doesNotMatch(html, /^<details[^>]*\bopen(?:=| |>)/);
  assert.match(html, /<summary[^>]*style="[^"]*min-height:\s*44px/);
  assert.match(html, /Execution evidence/);
  assert.match(html, /1 stop move · 1 partial · 2 targets/);
  assert.match(html, /HEAT \(MAE\)/);
  assert.match(html, /BEST \(MFE\)/);
  assert.match(html, /EFFICIENCY/);
  assert.match(html, /Partials slot/);
  assert.match(html, /PLAN VS ACTUAL/);
});

test("RM-E6 file length: TradeDetail.tsx shrank below 679 lines and disclosure stays <= 220 lines", () => {
  const detailLines = detailSource.split("\n").length;
  const disclosureLines = disclosureSource.split("\n").length;
  assert.ok(detailLines < 679, `TradeDetail.tsx must be strictly shorter than 679 lines (got ${detailLines})`);
  assert.ok(disclosureLines <= 220, `TradeDetailSecondaryDisclosure.tsx must be <= 220 lines (got ${disclosureLines})`);
});
