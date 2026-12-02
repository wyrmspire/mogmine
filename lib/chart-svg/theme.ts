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
  /** Turquoise for the settlement family (settlement, PDC, settle, 3 PM close) — the owner's grammar. */
  settlement: string;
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
  // The owner's grammar (2026-12-02): colour carries the level's role — red for resistance, green for
  // support, grey for neutral references, turquoise for the settlement family. An ADR band takes its
  // colour from its name (see levelColor); the adr slot here is the unrecognized-name fallback, the
  // neutral tone: never guessed red or green.
  levels: { resistance: "#D96C64", support: "#5FA271", adr: "#9CA3AF", neutral: "#9CA3AF" },
  settlement: "#4FB3A9",
  ema: ["#A78BFA", "#38BDF8", "#FBBF24", "#34D399", "#F472B6", "#94A3B8"],
  font: FONT, mono: MONO,
};

export const LIGHT: SvgTheme = {
  ...DARK,
  bg: "#FFFFFF", text: "#1B2030", muted: "#5B6475", gridColor: "#0B0E15", gridOpacity: 0.08, borderOpacity: 0.18,
  up: "#0E9F77", down: "#D6334A", upBorder: "#1B2030", downBorder: "#8A94A3",
  reward: "#0E9F77", risk: "#D6334A", entry: "#3B4252", vwap: "#C026A3", shelf: "#B7791F", pillText: "#FFFFFF",
  levels: { resistance: "#BC443B", support: "#2F7D4F", adr: "#6B7280", neutral: "#6B7280" },
  settlement: "#2A7F76",
  ema: ["#6D28D9", "#0369A1", "#B45309", "#047857", "#BE185D", "#475569"],
};

export const themeFor = (name: "dark" | "light" | undefined): SvgTheme => (name === "light" ? LIGHT : DARK);

const ADR_HIGH = /\bhigh\b/i;
const ADR_LOW = /\blow\b/i;
// The settlement family, named the way chart-levels.ts names it (Q-7): PDC is the settlement fallback,
// so the prior day close reads turquoise too. Settlement-type levels carry the neutral role; the name
// is what picks them out, the same trick the ADR bands use.
const SETTLEMENT = /\b(pdc|settle|settlement|3\s*pm\s*close)\b/i;

/**
 * The paint colour for a level — colour carries role (the owner's grammar, 2026-12-02):
 *   resistance -> red family · support -> green family · neutral (POC, opens, pivot) -> grey.
 *   settlement family (settlement, PDC, settle, 3 PM close) -> turquoise: those levels carry the
 *   neutral role, so the name picks them out of the neutral bucket.
 *   adr -> the name decides: "ADR High" / "ADR inner high" red, "ADR Low" / "ADR inner low" green.
 * An ADR name that reads neither way (or both) falls back to neutral: a band is never guessed red or green.
 * Truth keeps its own channel — line style is resolved in layers.ts, not here.
 */
export function levelColor(t: SvgTheme, role: LevelRole, names: string): string {
  if (role === "resistance") return t.levels.resistance;
  if (role === "support") return t.levels.support;
  if (role === "adr") {
    const high = ADR_HIGH.test(names);
    const low = ADR_LOW.test(names);
    if (high && !low) return t.levels.resistance;
    if (low && !high) return t.levels.support;
  }
  // Only the neutral role reaches here: resistance, support and adr returned above.
  if (SETTLEMENT.test(names)) return t.settlement;
  return t.levels.neutral;
}
