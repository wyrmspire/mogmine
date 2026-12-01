// SVG chart palettes. Candle, zone, VWAP and surface values come from the app tokens (lib/chart-paint.ts); the
// light palette only darkens them for a white page. Opacity is always a separate attribute (no rgba()) so any SVG
// renderer paints the same thing.
import { CHART_TOKENS, FILLED_CANDLE_DIRECTION_CUES } from "../chart-paint.ts";
import type { LevelRole } from "../chart-levels.ts";

export interface SvgTheme {
  bg: string; text: string; muted: string; gridColor: string; gridOpacity: number; borderOpacity: number;
  up: string; down: string; upBorder: string; downBorder: string;
  reward: string; risk: string; entry: string; vwap: string; shelf: string; pillText: string;
  levels: Record<LevelRole, string>;
  ema: string[];
  font: string; mono: string;
}

const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

export const DARK: SvgTheme = {
  bg: CHART_TOKENS.surface.bg, text: "#E9ECF2", muted: CHART_TOKENS.surface.axisText, gridColor: "#FFFFFF", gridOpacity: 0.06, borderOpacity: 0.12,
  up: CHART_TOKENS.candle.up, down: CHART_TOKENS.candle.down,
  upBorder: FILLED_CANDLE_DIRECTION_CUES.upBorder, downBorder: FILLED_CANDLE_DIRECTION_CUES.downBorder,
  reward: CHART_TOKENS.zone.reward, risk: CHART_TOKENS.zone.risk, entry: CHART_TOKENS.line.entry, vwap: CHART_TOKENS.line.vwap,
  shelf: "#F5B544", pillText: "#0B0E15",
  // Resistance orange and support blue, the app's colour-blind palette; dash style repeats the role (see layers.ts).
  levels: { resistance: "#F97316", support: "#3B82F6", adr: "#F5B544", neutral: "#9CA3AF" },
  ema: ["#A78BFA", "#38BDF8", "#FBBF24", "#34D399", "#F472B6", "#94A3B8"],
  font: FONT, mono: MONO,
};

export const LIGHT: SvgTheme = {
  ...DARK,
  bg: "#FFFFFF", text: "#1B2030", muted: "#5B6475", gridColor: "#0B0E15", gridOpacity: 0.08, borderOpacity: 0.18,
  up: "#0E9F77", down: "#D6334A", upBorder: "#1B2030", downBorder: "#8A94A3",
  reward: "#0E9F77", risk: "#D6334A", entry: "#3B4252", vwap: "#C026A3", shelf: "#B7791F", pillText: "#FFFFFF",
  levels: { resistance: "#C2410C", support: "#1D4ED8", adr: "#B45309", neutral: "#6B7280" },
  ema: ["#6D28D9", "#0369A1", "#B45309", "#047857", "#BE185D", "#475569"],
};

export const themeFor = (name: "dark" | "light" | undefined): SvgTheme => (name === "light" ? LIGHT : DARK);
