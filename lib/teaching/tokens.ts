/**
 * Semantic design tokens for MogMine Showmob Teaching Contract v1.
 * Maps semantic tone names to MogMine's obsidian/gold palette so AI-generated
 * teaching artifacts never supply raw hex values.
 */

export const OBSIDIAN_BG_HEX = "#0b0e14" as const;

export const SEMANTIC_TONES = [
  "note",
  "positive",
  "warning",
  "risk",
  "neutral",
  "gold",
] as const;

export type SemanticTone = (typeof SEMANTIC_TONES)[number];

export interface ToneToken {
  readonly tone: SemanticTone;
  readonly fgHex: string;
  readonly cssVar: string;
  readonly borderCssVar: string;
  readonly surfaceCssVar: string;
}

export const TONE_PALETTE: Record<SemanticTone, ToneToken> = {
  note: {
    tone: "note",
    fgHex: "#7dd3fc",
    cssVar: "var(--teach-tone-note, #7dd3fc)",
    borderCssVar: "var(--teach-tone-note-border, rgba(125, 211, 252, 0.35))",
    surfaceCssVar: "var(--teach-tone-note-bg, rgba(125, 211, 252, 0.08))",
  },
  positive: {
    tone: "positive",
    fgHex: "#34d399",
    cssVar: "var(--teach-tone-positive, #34d399)",
    borderCssVar: "var(--teach-tone-positive-border, rgba(52, 211, 153, 0.35))",
    surfaceCssVar: "var(--teach-tone-positive-bg, rgba(52, 211, 153, 0.08))",
  },
  warning: {
    tone: "warning",
    fgHex: "#fbbf24",
    cssVar: "var(--teach-tone-warning, #fbbf24)",
    borderCssVar: "var(--teach-tone-warning-border, rgba(251, 191, 36, 0.35))",
    surfaceCssVar: "var(--teach-tone-warning-bg, rgba(251, 191, 36, 0.08))",
  },
  risk: {
    tone: "risk",
    fgHex: "#f87171",
    cssVar: "var(--teach-tone-risk, #f87171)",
    borderCssVar: "var(--teach-tone-risk-border, rgba(248, 113, 113, 0.35))",
    surfaceCssVar: "var(--teach-tone-risk-bg, rgba(248, 113, 113, 0.08))",
  },
  neutral: {
    tone: "neutral",
    fgHex: "#cbd5e1",
    cssVar: "var(--teach-tone-neutral, #cbd5e1)",
    borderCssVar: "var(--teach-tone-neutral-border, rgba(203, 213, 225, 0.25))",
    surfaceCssVar: "var(--teach-tone-neutral-bg, rgba(203, 213, 225, 0.06))",
  },
  gold: {
    tone: "gold",
    fgHex: "#e5c158",
    cssVar: "var(--teach-tone-gold, #e5c158)",
    borderCssVar: "var(--teach-tone-gold-border, rgba(229, 193, 88, 0.4))",
    surfaceCssVar: "var(--teach-tone-gold-bg, rgba(229, 193, 88, 0.1))",
  },
};

function parseHexChannel(hex: string, offset: number): number {
  return parseInt(hex.slice(offset, offset + 2), 16) / 255;
}

function linearizeChannel(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid 6-digit hex color: ${hex}`);
  }
  const r = linearizeChannel(parseHexChannel(clean, 0));
  const g = linearizeChannel(parseHexChannel(clean, 2));
  const b = linearizeChannel(parseHexChannel(clean, 4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes WCAG 2.1 contrast ratio between two 6-digit hex colors.
 */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface PaletteContrastResult {
  readonly ok: boolean;
  readonly minRatio: number;
  readonly ratios: Record<SemanticTone, number>;
  readonly failingTones: SemanticTone[];
}

/**
 * Verifies every semantic tone achieves >= 4.5:1 WCAG AA contrast
 * against MogMine's obsidian background (#0b0e14).
 */
export function verifyPaletteContrast(
  minRatio = 4.5,
  bgHex: string = OBSIDIAN_BG_HEX
): PaletteContrastResult {
  const ratios = {} as Record<SemanticTone, number>;
  const failingTones: SemanticTone[] = [];

  for (const tone of SEMANTIC_TONES) {
    const ratio = contrastRatio(TONE_PALETTE[tone].fgHex, bgHex);
    ratios[tone] = Math.round(ratio * 100) / 100;
    if (ratio < minRatio) {
      failingTones.push(tone);
    }
  }

  return {
    ok: failingTones.length === 0,
    minRatio,
    ratios,
    failingTones,
  };
}

export type HeroDensity = "micro" | "short" | "full";

/**
 * Selects hero density from total block count:
 * - <= 2: "micro"
 * - <= 5: "short"
 * - > 5:  "full"
 */
export function heroDensityForBlockCount(count: number): HeroDensity {
  if (count <= 2) return "micro";
  if (count <= 5) return "short";
  return "full";
}
