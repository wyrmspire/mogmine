"use client";

import { useMemo, useState } from "react";
import {
  applyChronologicalCut,
  computeDefaultHoldoutSplit,
  freezeRecipeForValidation,
  normalizeSessions,
  reconcileRecipeChange,
  setHoldoutMode,
  unfreezeRecipe,
  validateHoldoutRun,
  type HoldoutSplit,
} from "@/lib/strategy-lab/holdout";

export interface StrategyLabHoldoutCardProps {
  /** Candidate session dates (YYYY-MM-DD) available for the run. */
  sessions: readonly string[];
  /** Current recipe fingerprint from recipeFingerprint(recipe). */
  recipeHash: string;
  /** Controlled holdout split and recipe lock state. */
  split: HoldoutSplit;
  /** Emits updated holdout state when stage, lock, or split boundary changes. */
  onChange: (next: HoldoutSplit) => void;
  /** Optional flag when the parent already cleared a prior lock after an edit. */
  recipeEditedReset?: boolean;
  /** Disables controls while a run is executing. */
  disabled?: boolean;
}

function rangeLabel(dates: readonly string[]): string {
  if (dates.length === 0) return "none";
  return dates.length === 1 ? dates[0] : `${dates[0]}–${dates[dates.length - 1]}`;
}

export function StrategyLabHoldoutCard({
  sessions,
  recipeHash,
  split,
  onChange,
  recipeEditedReset = false,
  disabled = false,
}: StrategyLabHoldoutCardProps) {
  const [lastLockedHash, setLastLockedHash] = useState<string | null>(null);
  const sortedSessions = useMemo(() => normalizeSessions(sessions), [sessions]);
  const effectiveSplit = useMemo(() => reconcileRecipeChange(split, recipeHash), [split, recipeHash]);
  const discovery = useMemo(() => normalizeSessions(effectiveSplit.discoverySessions), [effectiveSplit.discoverySessions]);
  const validation = useMemo(() => normalizeSessions(effectiveSplit.validationSessions), [effectiveSplit.validationSessions]);
  const inspected = useMemo(
    () => normalizeSessions(effectiveSplit.inspectedDiscoverySessions),
    [effectiveSplit.inspectedDiscoverySessions],
  );

  const hash8 = recipeHash.slice(0, 8) || "00000000";
  const isLocked = effectiveSplit.frozenRecipeHash !== null && effectiveSplit.frozenRecipeHash === recipeHash;
  const wasEditedAfterFreeze =
    (split.frozenRecipeHash !== null && split.frozenRecipeHash !== recipeHash)
    || (split.frozenRecipeHash === null && lastLockedHash !== null && lastLockedHash !== recipeHash)
    || recipeEditedReset;

  const validationEligibility = useMemo(
    () => validateHoldoutRun({
      mode: "validation",
      recipeHash,
      frozenRecipeHash: effectiveSplit.frozenRecipeHash,
      discoverySessions: discovery,
      validationSessions: validation,
      inspectedDiscoverySessions: inspected,
    }),
    [discovery, effectiveSplit.frozenRecipeHash, inspected, recipeHash, validation],
  );

  const activeVerdict = useMemo(
    () => validateHoldoutRun({
      mode: effectiveSplit.mode,
      recipeHash,
      frozenRecipeHash: effectiveSplit.frozenRecipeHash,
      discoverySessions: discovery,
      validationSessions: validation,
      inspectedDiscoverySessions: inspected,
    }),
    [discovery, effectiveSplit.frozenRecipeHash, effectiveSplit.mode, inspected, recipeHash, validation],
  );

  const screenState =
    sortedSessions.length === 0 ? "empty"
      : sortedSessions.length < 2 ? "insufficient-sessions"
        : wasEditedAfterFreeze ? "reset-to-discovery"
          : effectiveSplit.mode === "validation" && validationEligibility.allowed ? "validation-ready"
            : effectiveSplit.mode === "validation" ? "validation-blocked"
              : isLocked ? "frozen"
                : "discovery";

  const activeStageLabel = effectiveSplit.mode === "validation" && activeVerdict.allowed
    ? "Validation (held-out)"
    : "Discovery";
  const lockChip = isLocked
    ? `Locked · ${hash8}`
    : wasEditedAfterFreeze ? "Recipe edited — reset to discovery" : `Draft · ${hash8}`;

  function handleFreeze() {
    setLastLockedHash(recipeHash);
    onChange(freezeRecipeForValidation(effectiveSplit, recipeHash));
  }

  function handleUnfreeze() {
    setLastLockedHash(null);
    onChange(unfreezeRecipe(effectiveSplit));
  }

  function handleResetSplit() {
    const fresh = computeDefaultHoldoutSplit(sortedSessions);
    onChange({ ...effectiveSplit, discoverySessions: fresh.discoverySessions, validationSessions: fresh.validationSessions });
  }

  const canGrowHoldout = sortedSessions.length >= 2 && discovery.length > 1;
  const canShrinkHoldout = sortedSessions.length >= 2 && discovery.length < sortedSessions.length - 1;

  return (
    <section
      className="specular-card card-pad"
      data-state={screenState}
      aria-label="Held-out validation governance"
      style={{ display: "grid", gap: 10, minWidth: 0 }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
        <h3 className="sl-card-title" style={{ margin: 0 }}>Research split &amp; lock</h3>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }}>
          <span className="tag-chip">Hypothetical</span>
          <span className="tag-chip">{activeStageLabel}</span>
          <span className="tag-chip num">{lockChip}</span>
        </div>
      </div>

      <div className="seg-tabs" role="group" aria-label="Research stage" style={{ margin: 0 }}>
        <button
          type="button"
          className="seg-tab"
          aria-pressed={effectiveSplit.mode === "discovery"}
          disabled={disabled}
          onClick={() => onChange(setHoldoutMode(effectiveSplit, "discovery"))}
        >
          Discovery
        </button>
        <button
          type="button"
          className="seg-tab"
          aria-pressed={effectiveSplit.mode === "validation"}
          disabled={disabled || sortedSessions.length < 2}
          onClick={() => onChange(setHoldoutMode(effectiveSplit, "validation"))}
        >
          Validation (held-out)
        </button>
      </div>

      {wasEditedAfterFreeze ? (
        <p className="sl-notice" role="status">
          Recipe edited — reset to discovery. Freeze the updated recipe before running held-out validation.
        </p>
      ) : null}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, minWidth: 0 }}>
        {isLocked ? (
          <>
            <span className="sl-basis" style={{ alignSelf: "center", flex: "1 1 160px" }}>
              Locked · <span className="num">{hash8}</span>
            </span>
            <button type="button" className="sl-btn" disabled={disabled} onClick={handleUnfreeze}>
              Unlock recipe
            </button>
          </>
        ) : (
          <button type="button" className="sl-btn sl-btn--primary sl-btn--block" disabled={disabled} onClick={handleFreeze}>
            Freeze recipe for validation
          </button>
        )}
      </div>

      {sortedSessions.length === 0 ? (
        <p className="sl-hint" role="status">
          No sessions available yet — load archive sessions to build a chronological split.
        </p>
      ) : sortedSessions.length < 2 ? (
        <p className="sl-hint num" role="status">
          Only 1 session ({sortedSessions[0]}) available — discovery only; at least 2 sessions are needed for a held-out split.
        </p>
      ) : (
        <div style={{ display: "grid", gap: 8, minWidth: 0 }}>
          <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
            <p className="sl-basis num">Discovery sessions: {discovery.length} · {rangeLabel(discovery)}</p>
            <p className="sl-basis num">Validation holdout: {validation.length} · {rangeLabel(validation)}</p>
            {inspected.length > 0 ? (
              <p className="sl-data num">Inspected in discovery: {inspected.length} session{inspected.length === 1 ? "" : "s"}</p>
            ) : null}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 }} role="group" aria-label="Chronological split selector">
            <button
              type="button"
              className="sl-btn"
              style={{ flex: "1 1 104px" }}
              disabled={disabled || !canGrowHoldout}
              onClick={() => onChange(applyChronologicalCut(effectiveSplit, sortedSessions, discovery.length - 1))}
            >
              + Validation
            </button>
            <button
              type="button"
              className="sl-btn"
              style={{ flex: "1 1 104px" }}
              disabled={disabled || !canShrinkHoldout}
              onClick={() => onChange(applyChronologicalCut(effectiveSplit, sortedSessions, discovery.length + 1))}
            >
              − Validation
            </button>
            <button type="button" className="sl-btn" style={{ flex: "1 1 92px" }} disabled={disabled} onClick={handleResetSplit}>
              70 / 30 split
            </button>
          </div>

          <details className="sl-group">
            <summary><span>Session dates ({sortedSessions.length})</span></summary>
            <div style={{ display: "grid", gap: 4, paddingBottom: 8 }}>
              <p className="sl-excluded num">Discovery: {discovery.join(", ") || "none"}</p>
              <p className="sl-excluded num">Validation holdout: {validation.join(", ") || "none"}</p>
            </div>
          </details>
        </div>
      )}

      {!validationEligibility.allowed && sortedSessions.length >= 2 ? (
        <p
          className={effectiveSplit.mode === "validation" ? "sl-error-text" : "sl-hint"}
          role={effectiveSplit.mode === "validation" ? "alert" : "note"}
        >
          {effectiveSplit.mode === "validation" ? "Validation blocked: " : "Validation status: "}
          {validationEligibility.reason}
        </p>
      ) : null}
    </section>
  );
}
