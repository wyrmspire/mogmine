"use client";

// RV-1: the trade's chart on the Review queue card, so notes and tags are written while looking at it
// (owner, 2026-11-22). Under blind review the chart is sealed at the entry exactly as a drill front is
// (docs/23 §4.1): bars that closed by the entry, drawn as an open trade, no marks, so nothing gives the
// result away. Candles load through the same cache as Trade Detail (`ensureCandles`, invariant 2).
import { useEffect, useMemo } from "react";
import { TradeChart } from "./TradeChart";
import { useTradeLevels } from "./useTradeLevels";
import { ensureCandles, useCandles } from "@/lib/candles";
import { joinSessionBars, tradeSessionVwapReport, vwapBandsOnBars, vwapOnBars } from "@/lib/chart-indicators";
import type { VwapBandPoint, VwapPoint } from "@/lib/chart-indicators";
import { cutAtEntry } from "@/lib/drills";
import { emaOnBars } from "@/lib/ema";
import type { EmaPoint } from "@/lib/ema";
import { useAccounts } from "@/lib/accounts-store";
import { usePrefs } from "@/lib/prefs";
import { resolveRSize, riskR } from "@/lib/r-size";
import { observeTrade } from "@/lib/trade-bar-validation";
import { deriveTrade, fromLegacy } from "@/lib/trade-document";
import { buildMarks } from "@/lib/trade-marks";
import { TIMEFRAME_MINUTES } from "@/lib/trades";
import type { TradeRecord } from "@/lib/trades";
import { hasRealVolume } from "@/lib/volume";

const NO_VWAP: readonly VwapPoint[] = [];
const NO_BANDS: readonly VwapBandPoint[] = [];
const NO_EMA: readonly EmaPoint[] = [];

export function ReviewChart({
  trade,
  sealed,
  zone,
  privacy,
  showIndicators = false,
  showLevels = false,
}: {
  trade: TradeRecord;
  sealed: boolean;
  zone: string;
  privacy: boolean;
  showIndicators?: boolean;
  showLevels?: boolean;
}) {
  const candles = useCandles(trade.id);
  const accounts = useAccounts();
  const prefs = usePrefs();
  useEffect(() => { ensureCandles(trade); }, [trade]);

  const ready = candles?.status === "ready" && candles.candles.length > 0;
  const timeframe = candles?.baseTimeframe ?? "1m";
  const sealedTrade = useMemo(() => ({ ...trade, exit_time: null, exit_price: null, status: "open" as const }), [trade]);
  const bars = useMemo(() => {
    if (!ready) return [];
    return sealed ? cutAtEntry(candles.candles, trade.entry_time, timeframe) : candles.candles;
  }, [ready, sealed, candles, trade.entry_time, timeframe]);
  const marks = useMemo(() => {
    if (sealed || !bars.length) return [];
    const derived = deriveTrade(fromLegacy(trade));
    const observed = observeTrade(derived, bars, TIMEFRAME_MINUTES[timeframe]);
    const accountRiskR = riskR(trade, resolveRSize(trade, accounts.accounts, prefs));
    return buildMarks(derived, observed, timeframe, "low", privacy, { candleTimes: bars.map(({ time }) => time), accountRiskR });
  }, [sealed, bars, trade, timeframe, privacy, accounts.accounts, prefs]);

  const indicatorsOn = showIndicators && !sealed;
  const levelsOn = indicatorsOn && showLevels;
  const vwapAnchor = indicatorsOn ? prefs.vwapAnchor : "off";
  const emaTf = indicatorsOn && prefs.ema200 ? timeframe : null;
  const levels = useTradeLevels(trade, levelsOn, vwapAnchor !== "off", emaTf);
  const sessionVwapReport = useMemo(() => (ready && vwapAnchor !== "off"
    ? tradeSessionVwapReport(
      trade,
      joinSessionBars(levels.sessionCandles, levels.sessionTimeframe, candles.candles, candles.baseTimeframe),
      candles.baseTimeframe,
      vwapAnchor,
    )
    : null), [ready, candles, trade, vwapAnchor, levels.sessionCandles, levels.sessionTimeframe]);
  const vwapLine = useMemo(
    () => (sessionVwapReport?.points && bars.length ? vwapOnBars(sessionVwapReport.points, bars, timeframe) : NO_VWAP),
    [sessionVwapReport, bars, timeframe],
  );
  const vwapBandsLine = useMemo(
    () => (sessionVwapReport?.bands && bars.length ? vwapBandsOnBars(sessionVwapReport.bands, bars, timeframe) : NO_BANDS),
    [sessionVwapReport, bars, timeframe],
  );
  const emaLine = useMemo(
    () => (emaTf && levels.ema200 && bars.length ? emaOnBars(levels.ema200.points, bars) : NO_EMA),
    [emaTf, levels.ema200, bars],
  );
  const volumeReal = useMemo(() => (indicatorsOn && bars.length ? hasRealVolume(bars) : false), [indicatorsOn, bars]);

  if (!candles || candles.status === "loading") {
    return <div className="chart-frame review-chart" aria-busy="true"><div className="chart-skeleton"><div className="skeleton" /><span>Loading the chart…</span></div></div>;
  }
  if (!ready) {
    // No market data means no chart (#25): say so in one line instead of drawing anything.
    return <p className="review-chart-none">No market bars for this trade, so there is no chart.</p>;
  }
  if (!bars.length) {
    return <p className="review-chart-none">No bars before the entry were saved, so the sealed chart is empty.</p>;
  }
  return (
    <div className="chart-frame review-chart">
      <TradeChart
        key={`${trade.id}-${sealed ? "sealed" : "open"}`}
        trade={sealed ? sealedTrade : trade}
        bars={bars}
        timeframe={timeframe}
        marks={marks}
        levels={levelsOn ? levels.lines : undefined}
        vwap={indicatorsOn ? vwapLine : undefined}
        vwapBands={indicatorsOn ? vwapBandsLine : undefined}
        vwapBandsMode={indicatorsOn ? prefs.vwapBands : undefined}
        vwapApproximate={indicatorsOn ? sessionVwapReport?.approximate : undefined}
        ema={indicatorsOn ? emaLine : undefined}
        emaApproximate={indicatorsOn ? levels.ema200?.approximate : undefined}
        showVolume={indicatorsOn && prefs.showVolume !== false && volumeReal}
        zone={zone}
        privacy={privacy}
      />
      {sealed && <span className="review-chart-seal">Sealed at entry</span>}
    </div>
  );
}
