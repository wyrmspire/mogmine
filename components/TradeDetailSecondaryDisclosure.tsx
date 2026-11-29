"use client";

import type { CSSProperties, ReactNode } from "react";
import type { ExitEfficiency } from "../lib/exit-efficiency.ts";
import { approx, formatPoints } from "../lib/format.ts";
import type { PlanVsActualComparison } from "../lib/plan-vs-actual.ts";
import type { StopMove, TradeRecord } from "../lib/trades.ts";
import { PlanVsActualSection } from "./PartialsCard";
import { StopMovesEditor } from "./StopMovesEditor";

export interface SecondaryDisclosureSummaryInput {
  stopMovesCount: number;
  partialsCount: number;
  targetsCount: number;
  hasPlan: boolean;
  planFidelity?: string | null;
  efficiencyPercent?: number | null;
  hasExcursions: boolean;
}

export interface SecondaryDisclosureSummary {
  title: string;
  parts: string[];
  detailText: string;
  ariaLabel: string;
}

/** Builds the collapsed summary title and named counts for Level-2 trade execution evidence. */
export function buildSecondaryDisclosureSummary(input: SecondaryDisclosureSummaryInput): SecondaryDisclosureSummary {
  const parts: string[] = [];
  if (input.stopMovesCount > 0) {
    parts.push(`${input.stopMovesCount} stop ${input.stopMovesCount === 1 ? "move" : "moves"}`);
  }
  if (input.partialsCount > 0) {
    parts.push(`${input.partialsCount} ${input.partialsCount === 1 ? "partial" : "partials"}`);
  }
  if (input.targetsCount > 0) {
    parts.push(`${input.targetsCount} ${input.targetsCount === 1 ? "target" : "targets"}`);
  }
  if (input.hasPlan) {
    parts.push(input.planFidelity ? input.planFidelity : "Plan vs actual");
  }
  if (input.efficiencyPercent != null) {
    parts.push(`Eff ${input.efficiencyPercent}%`);
  } else if (input.hasExcursions) {
    parts.push("MAE / MFE");
  }
  if (parts.length === 0) {
    parts.push("0 stop moves");
  }
  const title = "Execution evidence";
  const detailText = parts.join(" · ");
  return { title, parts, detailText, ariaLabel: `${title}: ${detailText}` };
}

export interface TradeDetailSecondaryDisclosureProps {
  trade: TradeRecord;
  mae: number | null;
  mfe: number | null;
  exCoverage: "complete" | "partial" | null;
  exitEff: ExitEfficiency | null;
  planVsActual: PlanVsActualComparison;
  onStopMovesChange: (moves: StopMove[]) => void;
  onSuggestMovedStop?: () => void;
  partials?: ReactNode;
}

const SUMMARY_STYLE: CSSProperties = { minHeight: 44 };
const SUMMARY_ROW_STYLE: CSSProperties = {
  display: "flex",
  flex: 1,
  minWidth: 0,
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
};
const SUMMARY_META_STYLE: CSSProperties = {
  fontWeight: 500,
  fontSize: "0.6875rem",
  color: "var(--text-dim)",
  fontVariantNumeric: "tabular-nums",
  textAlign: "right",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const EXCURSION_GRID_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  borderBottom: "1px solid var(--border-subtle)",
};
const EXCURSION_CELL_STYLE: CSSProperties = {
  padding: "9px 4px",
  textAlign: "center",
  borderRight: "1px solid var(--border-subtle)",
  fontFamily: "var(--font-mono)",
  fontVariantNumeric: "tabular-nums",
  minWidth: 0,
};
const LAST_CELL_STYLE: CSSProperties = { ...EXCURSION_CELL_STYLE, borderRight: 0 };
const CELL_LABEL_STYLE: CSSProperties = {
  display: "block",
  color: "var(--text-muted)",
  fontSize: "0.6875rem",
  letterSpacing: "0.09em",
  fontWeight: 700,
};
const CELL_VALUE_STYLE: CSSProperties = { fontSize: "0.75rem", overflowWrap: "anywhere" };
const EMPTY_VALUE_STYLE: CSSProperties = { ...CELL_VALUE_STYLE, color: "var(--text-faint)", fontWeight: 500 };

/** Level-2 progressive disclosure for excursion breakdown, stop-move history, partials, and plan-vs-actual. */
export function TradeDetailSecondaryDisclosure({
  trade,
  mae,
  mfe,
  exCoverage,
  exitEff,
  planVsActual,
  onStopMovesChange,
  onSuggestMovedStop,
  partials,
}: TradeDetailSecondaryDisclosureProps) {
  const partialTag = exCoverage === "partial" ? " · partial" : "";
  const summary = buildSecondaryDisclosureSummary({
    stopMovesCount: trade.stop_moves?.length ?? 0,
    partialsCount: trade.partial_exits?.length ?? 0,
    targetsCount: trade.partial_targets?.length ?? 0,
    hasPlan: planVsActual.hasPlan && planVsActual.rows.length > 0,
    planFidelity: planVsActual.fidelity,
    efficiencyPercent: exitEff?.efficiencyPercent ?? null,
    hasExcursions: mae != null || mfe != null,
  });

  return (
    <details className="trade-secondary-disclosure">
      <summary aria-label={summary.ariaLabel} style={SUMMARY_STYLE}>
        <span style={SUMMARY_ROW_STYLE}>
          <span>{summary.title}</span>
          <span style={SUMMARY_META_STYLE}>{summary.detailText}</span>
        </span>
      </summary>
      <div className="trade-secondary-content">
        <div className="trade-excursion-breakdown" style={EXCURSION_GRID_STYLE} aria-label="Excursion and efficiency">
          <div
            style={EXCURSION_CELL_STYLE}
            title={exCoverage === "partial" ? "Partial estimate from the available candles inside the hold" : "Worst price against you during the hold, estimated from bars"}
          >
            <small style={CELL_LABEL_STYLE}>HEAT (MAE){partialTag}</small>
            <b style={mae == null ? EMPTY_VALUE_STYLE : CELL_VALUE_STYLE}>
              {mae == null ? "—" : approx(formatPoints(Math.min(0, mae), trade.symbol))}
            </b>
          </div>
          <div
            style={EXCURSION_CELL_STYLE}
            title={exCoverage === "partial" ? "Partial estimate from the available candles inside the hold" : "Best price in your favour during the hold, estimated from bars"}
          >
            <small style={CELL_LABEL_STYLE}>BEST (MFE){partialTag}</small>
            <b style={mfe == null ? EMPTY_VALUE_STYLE : CELL_VALUE_STYLE}>
              {mfe == null ? "—" : approx(formatPoints(Math.max(0, mfe), trade.symbol))}
            </b>
          </div>
          <div
            style={LAST_CELL_STYLE}
            title={exitEff ? exitEff.summary : "Ratio of realized gain to the best gain available during the hold"}
          >
            <small style={CELL_LABEL_STYLE}>EFFICIENCY{partialTag}</small>
            <b style={exitEff?.efficiencyPercent == null ? EMPTY_VALUE_STYLE : CELL_VALUE_STYLE}>
              {exitEff?.efficiencyPercent != null ? `${exitEff.efficiencyPercent}%` : "—"}
            </b>
          </div>
        </div>
        {/* The frozen first stop once the working stop has moved, or why R is blank (R-10). */}
        {/* G2 (#36): Interactive stop-move editor & widening suggestion (UX-33) */}
        <StopMovesEditor
          trade={trade}
          onChange={onStopMovesChange}
          onSuggestMovedStop={!trade.quick_tags.includes("Moved Stop") ? onSuggestMovedStop : undefined}
        />
        {partials}
        <PlanVsActualSection comparison={planVsActual} />
      </div>
    </details>
  );
}
