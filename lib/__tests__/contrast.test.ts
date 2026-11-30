import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHART_TOKENS, FILLED_CANDLE_DIRECTION_CUES, filledCandleColors } from "../chart-paint.ts";
import { DESIGN_CONTRAST } from "../design-contrast.ts";
import { DEFAULT_CARD_THEME } from "../shareCard.ts";

// Exact WCAG 2.2 relative luminance and contrast ratio (no external packages).
function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim();
  const full = /^#([0-9a-f]{6})$/i.exec(clean);
  if (full) {
    const n = Number.parseInt(full[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const short = /^#([0-9a-f]{3})$/i.exec(clean);
  if (short) {
    return [
      Number.parseInt(short[1][0] + short[1][0], 16),
      Number.parseInt(short[1][1] + short[1][1], 16),
      Number.parseInt(short[1][2] + short[1][2], 16),
    ];
  }
  throw new Error(`Expected hex colour, received: ${hex}`);
}

function wcagRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = wcagRelativeLuminance(fgHex);
  const l2 = wcagRelativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// Exact APCA-W3 0.0.98G-4g contrast (Lc), implemented inline without external packages.
const APCA = {
  sRco: 0.2126729,
  sGco: 0.7151522,
  sBco: 0.0721750,
  mainTRC: 2.4,
  blkThrs: 0.022,
  blkClmp: 1.414,
  normBG: 0.56,
  normTXT: 0.57,
  revTXT: 0.62,
  revBG: 0.65,
  scaleBoW: 1.14,
  scaleWoB: 1.14,
  loBoWoffset: 0.027,
  loWoBoffset: 0.027,
  loClip: 0.1,
  deltaYmin: 0.0005,
} as const;

function apcaScreenLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => (channel / 255) ** APCA.mainTRC);
  let y = APCA.sRco * r + APCA.sGco * g + APCA.sBco * b;
  if (y <= APCA.blkThrs) {
    y += (APCA.blkThrs - y) ** APCA.blkClmp;
  }
  return y;
}

function apcaLc(textHex: string, bgHex: string): number {
  const txtY = apcaScreenLuminance(textHex);
  const bgY = apcaScreenLuminance(bgHex);
  if (Math.abs(bgY - txtY) < APCA.deltaYmin) return 0;

  if (bgY > txtY) {
    const sapc = (bgY ** APCA.normBG - txtY ** APCA.normTXT) * APCA.scaleBoW;
    return sapc < APCA.loClip ? 0 : (sapc - APCA.loBoWoffset) * 100;
  }
  const sapc = (bgY ** APCA.revBG - txtY ** APCA.revTXT) * APCA.scaleWoB;
  return sapc > -APCA.loClip ? 0 : (sapc + APCA.loWoBoffset) * 100;
}

function compositeOver(color: string, bgHex: string): string {
  if (color.trim().startsWith("#")) return color;
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(color.trim());
  if (!match) throw new Error(`Unsupported colour for compositing: ${color}`);
  const rgb = [Number(match[1]), Number(match[2]), Number(match[3])];
  const alpha = match[4] == null ? 1 : Number(match[4]);
  const bg = parseHex(bgHex);
  const mixed = rgb.map((c, idx) => Math.round(c * alpha + bg[idx] * (1 - alpha)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

const cssSource = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");

function parseCssBlock(selectorPattern: RegExp): Map<string, string> {
  const body = selectorPattern.exec(cssSource)?.[1] ?? "";
  const tokens = new Map<string, string>();
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    tokens.set(`--${name}`, value.trim().toLowerCase());
  }
  return tokens;
}

const rootTokens = parseCssBlock(/:root\s*\{([^}]*)\}/);
const blueOrangeOverrides = parseCssBlock(/\[data-palette="blue-orange"\]\s*\{([^}]*)\}/);
const blueOrangeTokens = new Map([...rootTokens, ...blueOrangeOverrides]);

const SURFACES = ["--bg-obsidian", "--bg-surface", "--bg-elevated"] as const;
const BODY_TEXT_TOKENS = ["--text-primary"] as const;
const LABEL_TEXT_TOKENS = [
  "--text-muted",
  "--text-faint",
  "--chart-axis-text",
  "--loss-text",
  "--profit-text",
] as const;

const MIN_WCAG_AA = 4.5;
const MIN_APCA_BODY = 75;
const MIN_APCA_LABEL = 60;

function assertTokenContrast(
  label: string,
  fgHex: string,
  bgName: string,
  bgHex: string,
  minApca: number,
) {
  const wcag = wcagContrastRatio(fgHex, bgHex);
  const lc = Math.abs(apcaLc(fgHex, bgHex));
  assert.ok(
    wcag >= MIN_WCAG_AA,
    `${label} (${fgHex}) on ${bgName} (${bgHex}) failed WCAG 2.2 AA: ${wcag.toFixed(2)} < ${MIN_WCAG_AA}`,
  );
  assert.ok(
    lc >= minApca,
    `${label} (${fgHex}) on ${bgName} (${bgHex}) failed APCA 0.0.98G: Lc ${lc.toFixed(1)} < ${minApca}`,
  );
}

test("WCAG 2.2 and APCA 0.0.98G reference calibration pairs", () => {
  assert.equal(wcagContrastRatio("#ffffff", "#000000"), 21);
  assert.ok(Math.abs(apcaLc("#000000", "#ffffff") - 106.04) < 0.05);
  assert.ok(Math.abs(Math.abs(apcaLc("#ffffff", "#000000")) - 107.88) < 0.05);
});

for (const [paletteName, tokenMap] of [
  ["default (:root)", rootTokens],
  ["blue-orange", blueOrangeTokens],
] as const) {
  test(`${paletteName}: all text tokens pass WCAG 2.2 AA (>= 4.5) and APCA (Lc >= 75 body, >= 60 labels) on all 3 surfaces`, () => {
    for (const surface of SURFACES) {
      const bgHex = tokenMap.get(surface);
      assert.ok(bgHex, `Missing ${surface} in ${paletteName}`);

      for (const token of BODY_TEXT_TOKENS) {
        const fgHex = tokenMap.get(token);
        assert.ok(fgHex, `Missing ${token} in ${paletteName}`);
        assertTokenContrast(`${paletteName} ${token}`, fgHex, surface, bgHex, MIN_APCA_BODY);
      }

      for (const token of LABEL_TEXT_TOKENS) {
        const fgHex = tokenMap.get(token);
        assert.ok(fgHex, `Missing ${token} in ${paletteName}`);
        assertTokenContrast(`${paletteName} ${token}`, fgHex, surface, bgHex, MIN_APCA_LABEL);
      }
    }
  });
}

test("lib/design-contrast.ts matches :root tokens and meets WCAG 2.2 AA + APCA Lc >= 60 on all 3 surfaces", () => {
  assert.equal(DESIGN_CONTRAST.textMuted.toLowerCase(), rootTokens.get("--text-muted"));
  assert.equal(DESIGN_CONTRAST.textFaint.toLowerCase(), rootTokens.get("--text-faint"));
  assert.equal(DESIGN_CONTRAST.chartAxis.toLowerCase(), rootTokens.get("--chart-axis-text"));
  assert.equal(DESIGN_CONTRAST.lossText.toLowerCase(), rootTokens.get("--loss-text"));

  for (const surface of SURFACES) {
    const bgHex = rootTokens.get(surface)!;
    assertTokenContrast("DESIGN_CONTRAST.textMuted", DESIGN_CONTRAST.textMuted, surface, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DESIGN_CONTRAST.textFaint", DESIGN_CONTRAST.textFaint, surface, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DESIGN_CONTRAST.chartAxis", DESIGN_CONTRAST.chartAxis, surface, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DESIGN_CONTRAST.lossText", DESIGN_CONTRAST.lossText, surface, bgHex, MIN_APCA_LABEL);
  }
});

test("lib/chart-paint.ts tokens match CSS and meet WCAG 2.2 AA + APCA Lc >= 60", () => {
  assert.equal(CHART_TOKENS.surface.axisText.toLowerCase(), rootTokens.get("--chart-axis-text"));
  assert.equal(CHART_TOKENS.line.labelMuted.toLowerCase(), rootTokens.get("--text-muted"));

  const chartSurfaces: Array<[string, string]> = [
    ["CHART_TOKENS.surface.bg", CHART_TOKENS.surface.bg],
    ...SURFACES.map((s): [string, string] => [s, rootTokens.get(s)!]),
  ];
  for (const [surfaceName, bgHex] of chartSurfaces) {
    assertTokenContrast("CHART_TOKENS.surface.axisText", CHART_TOKENS.surface.axisText, surfaceName, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("CHART_TOKENS.line.labelMuted", CHART_TOKENS.line.labelMuted, surfaceName, bgHex, MIN_APCA_LABEL);
  }

  const ghostBg = compositeOver(CHART_TOKENS.chip.ghost, CHART_TOKENS.surface.bg);
  assertTokenContrast("CHART_TOKENS.chip.ghostText", CHART_TOKENS.chip.ghostText, "chip.ghost", ghostBg, MIN_APCA_LABEL);

  const chipPairs: Array<[string, string, string]> = [
    ["classic reward", CHART_TOKENS.chip.text, CHART_TOKENS.chip.reward],
    ["classic risk", CHART_TOKENS.chip.text, CHART_TOKENS.chip.risk],
    ["classic warn", CHART_TOKENS.chip.text, CHART_TOKENS.chip.warn],
    ["neutral", CHART_TOKENS.chip.neutralText, CHART_TOKENS.chip.neutral],
    ["blue-orange reward", CHART_TOKENS.chip.text, CHART_TOKENS.blueOrange.chipReward],
    ["blue-orange risk", CHART_TOKENS.chip.text, CHART_TOKENS.blueOrange.chipRisk],
    ["blue-orange warn", CHART_TOKENS.chip.text, CHART_TOKENS.blueOrange.chipWarn],
  ];
  for (const [name, fg, bg] of chipPairs) {
    assertTokenContrast(`chip(${name})`, fg, `chip-bg(${name})`, bg, MIN_APCA_LABEL);
  }
});

test("DEFAULT_CARD_THEME in lib/shareCard.ts passes WCAG 2.2 AA and APCA on CSS and card surfaces", () => {
  const cardSurfaces: Array<[string, string]> = [
    ...SURFACES.map((s): [string, string] => [s, rootTokens.get(s)!]),
    ["DEFAULT_CARD_THEME.chartBg", DEFAULT_CARD_THEME.chartBg],
    ["DEFAULT_CARD_THEME.surface", DEFAULT_CARD_THEME.surface],
    ["DEFAULT_CARD_THEME.elevated", DEFAULT_CARD_THEME.elevated],
  ];

  for (const [surfaceName, bgHex] of cardSurfaces) {
    assertTokenContrast("DEFAULT_CARD_THEME.textPrimary", DEFAULT_CARD_THEME.textPrimary, surfaceName, bgHex, MIN_APCA_BODY);
    assertTokenContrast("DEFAULT_CARD_THEME.textMuted", DEFAULT_CARD_THEME.textMuted, surfaceName, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DEFAULT_CARD_THEME.chartAxis", DEFAULT_CARD_THEME.chartAxis, surfaceName, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DEFAULT_CARD_THEME.lossText", DEFAULT_CARD_THEME.lossText, surfaceName, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DEFAULT_CARD_THEME.profitText", DEFAULT_CARD_THEME.profitText, surfaceName, bgHex, MIN_APCA_LABEL);
    assertTokenContrast("DEFAULT_CARD_THEME.labelMuted", DEFAULT_CARD_THEME.labelMuted, surfaceName, bgHex, MIN_APCA_LABEL);
  }
});

test("DS-02: filled candles and direction cues maintain grayscale luminance separation", () => {
  const classicSep = Math.abs(
    wcagRelativeLuminance(CHART_TOKENS.candle.up) - wcagRelativeLuminance(CHART_TOKENS.candle.down),
  );
  const blueOrangeSep = Math.abs(
    wcagRelativeLuminance(CHART_TOKENS.blueOrange.candleUp) - wcagRelativeLuminance(CHART_TOKENS.blueOrange.candleDown),
  );
  const borderSep = Math.abs(
    wcagRelativeLuminance(FILLED_CANDLE_DIRECTION_CUES.upBorder) - wcagRelativeLuminance(FILLED_CANDLE_DIRECTION_CUES.downBorder),
  );
  // Wicks take the fill colour, so they keep the fills' separation.
  const wicks = filledCandleColors(CHART_TOKENS.candle.up, CHART_TOKENS.candle.down);
  assert.equal(wicks.wickUpColor, CHART_TOKENS.candle.up);
  assert.equal(wicks.wickDownColor, CHART_TOKENS.candle.down);

  assert.ok(classicSep >= 0.08, `Classic candle grayscale |ΔY| too small: ${classicSep.toFixed(4)}`);
  assert.ok(blueOrangeSep >= 0.08, `Blue-orange candle grayscale |ΔY| too small: ${blueOrangeSep.toFixed(4)}`);
  assert.ok(borderSep >= 0.4, `Filled candle border grayscale |ΔY| too small: ${borderSep.toFixed(4)}`);
});
