"use client";

import { setPrefs } from "@/lib/prefs";
import type { Prefs, VwapAnchorPref, VwapBandsMode } from "@/lib/prefs-sanitize";

const VWAP_CYCLE: readonly VwapAnchorPref[] = ["off", "rth", "globex"];
const BANDS_CYCLE: readonly VwapBandsMode[] = ["off", "1sd", "2sd"];
const VWAP_LABEL: Record<VwapAnchorPref, string> = { off: "VWAP: Off", rth: "VWAP: RTH", globex: "VWAP: Globex" };
const BANDS_LABEL: Record<VwapBandsMode, string> = { off: "Bands: Off", "1sd": "Bands: ±1σ", "2sd": "Bands: ±2σ" };

function nextIn<T>(list: readonly T[], current: T): T {
  const index = list.indexOf(current);
  return list[(index + 1) % list.length];
}

export interface DayReviewIndicatorBarProps {
  prefs: Prefs;
  showLevels: boolean;
  onToggleLevels: () => void;
}

/** Quick chart indicator & level controls for Daily Review trade cards (synced with shared chart prefs). */
export function DayReviewIndicatorBar({ prefs, showLevels, onToggleLevels }: DayReviewIndicatorBarProps) {
  const volumeOn = prefs.showVolume !== false;
  return (
    <div
      className="day-review-indicators"
      role="group"
      aria-label="Daily review chart indicators"
      style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}
    >
      <button
        type="button"
        className={showLevels ? "btn-primary" : "btn-secondary"}
        style={{ minHeight: 44 }}
        aria-pressed={showLevels}
        onClick={onToggleLevels}
      >
        Levels &amp; zones
      </button>
      <button
        type="button"
        className={prefs.vwapAnchor !== "off" ? "btn-primary" : "btn-secondary"}
        style={{ minHeight: 44 }}
        aria-pressed={prefs.vwapAnchor !== "off"}
        onClick={() => setPrefs({ vwapAnchor: nextIn(VWAP_CYCLE, prefs.vwapAnchor) })}
      >
        {VWAP_LABEL[prefs.vwapAnchor]}
      </button>
      {prefs.vwapAnchor !== "off" && (
        <button
          type="button"
          className={prefs.vwapBands !== "off" ? "btn-primary" : "btn-secondary"}
          style={{ minHeight: 44 }}
          aria-pressed={prefs.vwapBands !== "off"}
          onClick={() => setPrefs({ vwapBands: nextIn(BANDS_CYCLE, prefs.vwapBands) })}
        >
          {BANDS_LABEL[prefs.vwapBands]}
        </button>
      )}
      <button
        type="button"
        className={prefs.ema200 ? "btn-primary" : "btn-secondary"}
        style={{ minHeight: 44 }}
        aria-pressed={prefs.ema200}
        onClick={() => setPrefs({ ema200: !prefs.ema200 })}
      >
        200 EMA
      </button>
      <button
        type="button"
        className={volumeOn ? "btn-primary" : "btn-secondary"}
        style={{ minHeight: 44 }}
        aria-pressed={volumeOn}
        onClick={() => setPrefs({ showVolume: !volumeOn })}
      >
        Volume
      </button>
    </div>
  );
}
