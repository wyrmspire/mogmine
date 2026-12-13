"use client";

import { useState } from "react";
import {
  createPlannedLevel,
  PLAN_LIMITS,
  type PlannedLevel,
  type PlannedLevelKind,
} from "@/lib/plans";
import { specFor, toTicks } from "@/lib/trades";
import { stepPriceText } from "@/lib/entry-form";

interface PlanLevelsEditorProps {
  symbol: string;
  levels: readonly PlannedLevel[];
  onAddLevel: (level: PlannedLevel) => void;
  onRemoveLevel: (id: string) => void;
}

export function PlanLevelsEditor({
  symbol,
  levels,
  onAddLevel,
  onRemoveLevel,
}: PlanLevelsEditorProps) {
  const [levelPrice, setLevelPrice] = useState("");
  const [levelLabel, setLevelLabel] = useState("");
  const [levelKind, setLevelKind] = useState<PlannedLevelKind>("level");
  const [levelError, setLevelError] = useState("");

  const spec = specFor(symbol);
  const step = spec ? spec.tickSize : 0.25;

  const stepLevelPrice = (steps: number) => {
    setLevelPrice((curr) => stepPriceText(curr, steps, symbol, ""));
    setLevelError("");
  };

  const addLevel = () => {
    const numPrice = Number(levelPrice);
    if (!levelPrice || !Number.isFinite(numPrice)) {
      setLevelError("Enter a price");
      return;
    }
    if (!spec) {
      setLevelError("Invalid symbol");
      return;
    }
    const ticks = toTicks(numPrice, symbol);
    if (ticks == null) {
      setLevelError(`Price must snap to ${spec.tickSize} tick`);
      return;
    }
    const trimmedLabel = levelLabel.trim();
    if (!trimmedLabel) {
      setLevelError("Enter a label (e.g. PDH Globex, S1, Gap)");
      return;
    }
    if (levels.length >= PLAN_LIMITS.maxLevels) {
      setLevelError(`Maximum ${PLAN_LIMITS.maxLevels} levels allowed`);
      return;
    }

    const created = createPlannedLevel({
      price: numPrice,
      symbol,
      label: trimmedLabel,
      kind: levelKind,
    });
    if (!created) {
      setLevelError("Could not add level");
      return;
    }

    onAddLevel(created);
    setLevelPrice("");
    setLevelLabel("");
    setLevelError("");
  };

  return (
    <div className="chip-group" role="group" aria-label="Planned levels">
      <h4>Planned Levels ({levels.length})</h4>
      {levels.length > 0 && (
        <ul className="planned-level-list">
          {levels.map((lvl) => (
            <li key={lvl.id} className="planned-level-row">
              <span className="planned-level-label">
                <b>{lvl.label}</b>
                {lvl.kind !== "level" && <small> ({lvl.kind.replace("_", " ")})</small>}
              </span>
              <span className="planned-level-price num tabular-nums">{lvl.price.toFixed(2)}</span>
              <button
                type="button"
                className="icon-button level-del-btn"
                style={{ minHeight: 44, minWidth: 44 }}
                onClick={() => onRemoveLevel(lvl.id)}
                aria-label={`Remove level ${lvl.label}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Level input builder */}
      <div className="add-level-box">
        <div className="level-inputs-row">
          <div className="price-row" style={{ flex: 1 }}>
            <label htmlFor="plan-level-price">Price</label>
            <button
              type="button"
              className="tick-step"
              style={{ minHeight: 44, minWidth: 44 }}
              aria-label="Level price down one tick"
              onClick={() => stepLevelPrice(-1)}
            >
              −
            </button>
            <input
              id="plan-level-price"
              className="num"
              inputMode="decimal"
              type="number"
              step={step}
              placeholder="0.00"
              value={levelPrice}
              onChange={(e) => {
                setLevelPrice(e.target.value);
                setLevelError("");
              }}
            />
            <button
              type="button"
              className="tick-step"
              style={{ minHeight: 44, minWidth: 44 }}
              aria-label="Level price up one tick"
              onClick={() => stepLevelPrice(1)}
            >
              +
            </button>
          </div>

          <div className="field" style={{ flex: 1, minWidth: 100 }}>
            <label htmlFor="plan-level-label">Label</label>
            <input
              id="plan-level-label"
              type="text"
              maxLength={PLAN_LIMITS.label}
              placeholder="e.g. PDH Globex, S1, Gap"
              value={levelLabel}
              onChange={(e) => {
                setLevelLabel(e.target.value);
                setLevelError("");
              }}
            />
          </div>
        </div>

        <div className="level-controls-row">
          <div className="chip-row">
            {(["level", "zone_low", "zone_high"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className="chip"
                style={{ minHeight: 44 }}
                aria-pressed={levelKind === k}
                onClick={() => setLevelKind(k)}
              >
                {k === "level" ? "Level" : k === "zone_low" ? "Zone Low" : "Zone High"}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn-secondary add-level-btn"
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={addLevel}
          >
            ＋ Add Level
          </button>
        </div>
        {levelError && <p className="error" style={{ margin: "4px 0 0" }}>{levelError}</p>}
      </div>
    </div>
  );
}
