// Pure synthetic MES 5m Studio specimen powered by lib/chart-svg (never a fake SVG).
// Dated 2026-04-21 (Globex warmup + 08:30-11:05 CT visible window). Never paints MFE/MAE.
import type { ChartDocument } from "./chart-svg/document.ts";
import { renderChartSvg } from "./chart-svg/render.ts";
import type { Candle } from "./trades.ts";

const MIN_MS = 60_000;
const BAR_MS = 5 * MIN_MS;

export const STUDIO_SPECIMEN_META = {
  symbol: "MES",
  timeframe: "5m",
  sessionLabel: "21 APR 2026 · 08:30–11:05 CT",
  title: "Sweep & reclaim / long",
  refPrice: 5992.25,
  entry: 5992.25,
  stop: 5982.50,
  target: 6000.00,
  riskPts: 9.75,
  plannedR: 0.79,
} as const;

function buildSyntheticBars(): { warmup: Candle[]; visible: Candle[] } {
  // 2026-04-20 17:00 CT (22:00 UTC) Globex open -> 2026-04-21 08:25 CT (13:25 UTC) warmup
  const globexOpenMs = Date.parse("2026-04-20T22:00:00Z");
  const rthOpenMs = Date.parse("2026-04-21T13:30:00Z"); // 08:30 CT
  const warmup: Candle[] = [];
  for (let t = globexOpenMs; t < rthOpenMs; t += BAR_MS) {
    const idx = Math.floor((t - globexOpenMs) / BAR_MS);
    const wave = Math.sin(idx * 0.14) * 3.5;
    const base = 5993 + wave;
    const open = Math.round(base * 4) / 4;
    const close = Math.round((base + (idx % 3 === 0 ? 0.75 : -0.5)) * 4) / 4;
    const high = Math.max(open, close) + 1.25;
    const low = Math.min(open, close) - 1.25;
    warmup.push({ time: t, open, high, low, close, volume: 180 + (idx % 7) * 35 });
  }

  // Visible 08:30–11:05 CT (32 x 5m bars): sweep below PDL 5990.00, reclaim, push toward PDH 6000.00
  const closes = [
    5997.5, 5995.75, 5994.25, 5992.5, 5990.75, 5987.25, 5984.5, 5986.25,
    5988.75, 5990.5, 5991.75, 5993.25, 5994.75, 5996.0, 5995.25, 5993.75,
    5991.5, 5989.25, 5988.0, 5989.75, 5991.25, 5992.5, 5994.0, 5995.5,
    5996.75, 5995.0, 5993.5, 5991.75, 5990.5, 5991.25, 5992.0, 5992.25,
  ];
  const visible: Candle[] = closes.map((close, i) => {
    const prev = i === 0 ? 5998.0 : closes[i - 1];
    const open = prev;
    const wickUp = i === 13 || i === 24 ? 1.5 : 0.75;
    const wickDn = i === 6 ? 1.5 : i === 18 ? 1.25 : 0.75;
    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDn;
    const volume = 320 + ((i * 73) % 410) + (i === 6 || i === 18 || i === 31 ? 260 : 0);
    return { time: rthOpenMs + i * BAR_MS, open, high, low, close, volume };
  });

  return { warmup, visible };
}

export function renderStudioSpecimenSvg(
  width: number,
  height: number,
  options?: { compact?: boolean },
): string {
  const { warmup, visible } = buildSyntheticBars();
  const fromIso = new Date(visible[0].time).toISOString();
  const decisionMs = visible[visible.length - 1].time + BAR_MS;
  const toIso = new Date(decisionMs + 4 * BAR_MS).toISOString();

  const doc: ChartDocument = {
    symbol: STUDIO_SPECIMEN_META.symbol,
    timeframe: "5m",
    from: fromIso,
    to: toIso,
    width,
    height,
    decision_at: new Date(visible[visible.length - 1].time).toISOString(),
    layers: {
      candles: true,
      volume: "pane",
      vwap: true,
      vwap_bands: true,
      ema: [200],
      levels: [
        { price: 6000.00, label: "PDH", role: "resistance", known_at: "2026-04-21T13:25:00.000Z" },
        { price: 5996.50, label: "ONH", role: "resistance", known_at: "2026-04-21T13:25:00.000Z" },
        { price: 5993.00, label: "settle", role: "neutral", known_at: "2026-04-21T13:25:00.000Z" },
        { price: 5990.00, label: "PDL", role: "support", known_at: "2026-04-21T13:25:00.000Z" },
      ],
      shelves: [
        { low: 5999.25, high: 6000.75, label: "resistance", constituents: ["PDH"] },
        { low: 5989.25, high: 5990.75, label: "support", constituents: ["PDL"] },
      ],
      positions: [
        {
          side: "long",
          entry: STUDIO_SPECIMEN_META.entry,
          stop: STUDIO_SPECIMEN_META.stop,
          target: STUDIO_SPECIMEN_META.target,
          entry_at: new Date(visible[visible.length - 1].time).toISOString(),
        },
      ],
    },
  };

  return renderChartSvg(doc, visible, {
    warmup,
    futureSlots: 4,
    requireFullSessionVwap: true,
    compactHeader: options?.compact,
  });
}
