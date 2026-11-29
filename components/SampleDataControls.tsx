"use client";

import { useState } from "react";
import { formatSampleStateLabel } from "@/lib/sample-lifecycle";

export interface SampleDataControlsProps {
  realCount: number;
  sampleCount: number;
  showSamples: boolean;
  onToggleShowSamples: () => void;
  onClearSamples: () => void;
  onRestoreSamples: () => void;
}

export function SampleDataControls({
  realCount,
  sampleCount,
  showSamples,
  onToggleShowSamples,
  onClearSamples,
  onRestoreSamples,
}: SampleDataControlsProps) {
  const [confirmingClear, setConfirmingClear] = useState(false);
  const stateLabel = formatSampleStateLabel(realCount, sampleCount);
  const demoNoun = sampleCount === 1 ? "trade" : "trades";
  const realNoun = realCount === 1 ? "trade" : "trades";

  return (
    <section className="specular-card card-pad" aria-label="Sample and demo data controls">
      <div className="card-head" style={{ marginBottom: 8 }}>
        <h3>Sample / Demo Data</h3>
        <span className="tag-chip num" aria-label={`Sample data status: ${stateLabel}`}>
          {stateLabel}
        </span>
      </div>

      <p className="muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
        <span className="num">{sampleCount}</span> demo {demoNoun} currently on this device{" "}
        (<span className="num">{realCount}</span> real {realNoun}). Demo trades are historical
        market scenarios and stay strictly isolated from real stats, review queues, badges,
        session summaries, and challenges.
      </p>

      <div
        className="toggle-row"
        style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 10 }}
      >
        <span>
          Show sample trades
          <small>
            Display demo trades alongside your feed when browsing. Real analytics always exclude them.
          </small>
        </span>
        <button
          type="button"
          className="switch-hit"
          style={{ minHeight: 44, minWidth: 44 }}
          role="switch"
          aria-checked={showSamples}
          aria-label="Show sample trades"
          onClick={onToggleShowSamples}
        >
          <span className="switch" data-checked={showSamples} aria-hidden="true" />
        </button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        {sampleCount > 0 ? (
          !confirmingClear && (
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 44, minWidth: 44 }}
              onClick={() => setConfirmingClear(true)}
            >
              Remove demo trades
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn-secondary"
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={() => {
              setConfirmingClear(false);
              onRestoreSamples();
            }}
          >
            Reload demo trades
          </button>
        )}
      </div>

      {sampleCount > 0 && confirmingClear && (
        <div
          className="banner"
          role="region"
          aria-label="Confirm removing demo trades"
          style={{ margin: "12px 0 0" }}
        >
          <span>
            Removes <span className="num">{sampleCount}</span> demo {demoNoun} only — your{" "}
            <span className="num">{realCount}</span> real {realNoun} stay untouched.
          </span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 44, minWidth: 44 }}
              onClick={() => {
                onClearSamples();
                setConfirmingClear(false);
              }}
            >
              Confirm remove
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ minHeight: 44, minWidth: 44 }}
              onClick={() => setConfirmingClear(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
