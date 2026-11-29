/**
 * Pure held-out validation governance for Strategy Lab (RM-J3).
 * No DOM, no React, no I/O: splits sessions chronologically, locks a recipe fingerprint
 * for validation, tracks inspected discovery sessions, and blocks leaky validation runs.
 */

export type HoldoutMode = "discovery" | "validation";

export type HoldoutSplit = {
  mode: HoldoutMode;
  frozenRecipeHash: string | null;
  discoverySessions: string[];
  validationSessions: string[];
  inspectedDiscoverySessions: string[];
};

export interface HoldoutValidationInput {
  mode: HoldoutMode;
  recipeHash: string;
  frozenRecipeHash: string | null;
  discoverySessions: readonly string[];
  validationSessions: readonly string[];
  inspectedDiscoverySessions: readonly string[];
}

export type HoldoutValidationVerdict =
  | { allowed: true; stage: HoldoutMode; reason: null }
  | { allowed: false; stage: "discovery"; reason: string };

export interface HoldoutResearchPlan {
  mode: HoldoutMode;
  frozenRecipeHash?: string;
  discoverySessions: string[];
  validationSessions: string[];
  priorTrialCount?: number;
}

/** Deduplicates and chronologically sorts session date strings (YYYY-MM-DD sorts lexicographically). */
export function normalizeSessions(sessions: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of sessions) {
    const trimmed = raw.trim();
    if (trimmed.length > 0) unique.add(trimmed);
  }
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Chronologically splits sorted session dates into earliest discovery (~70%) and
 * latest uninspected validation (~30%). Handles < 2 sessions cleanly.
 */
export function computeDefaultHoldoutSplit(
  sessions: readonly string[],
  validationRatio = 0.3,
): HoldoutSplit {
  const sorted = normalizeSessions(sessions);
  if (sorted.length < 2) {
    return {
      mode: "discovery",
      frozenRecipeHash: null,
      discoverySessions: sorted,
      validationSessions: [],
      inspectedDiscoverySessions: [],
    };
  }

  const ratio = typeof validationRatio === "number" && Number.isFinite(validationRatio)
    ? Math.min(Math.max(validationRatio, 0), 1)
    : 0.3;

  if (ratio <= 0) {
    return {
      mode: "discovery",
      frozenRecipeHash: null,
      discoverySessions: sorted,
      validationSessions: [],
      inspectedDiscoverySessions: [],
    };
  }

  const validationCount = Math.max(1, Math.min(sorted.length - 1, Math.round(sorted.length * ratio)));
  const splitIndex = sorted.length - validationCount;

  return {
    mode: "discovery",
    frozenRecipeHash: null,
    discoverySessions: sorted.slice(0, splitIndex),
    validationSessions: sorted.slice(splitIndex),
    inspectedDiscoverySessions: [],
  };
}

/**
 * Enforces held-out validation governance:
 * - Discovery runs are always allowed.
 * - Validation requires: (a) matching frozen recipe hash, (b) non-empty validation sessions,
 *   and (c) zero overlap with discoverySessions or inspectedDiscoverySessions.
 */
export function validateHoldoutRun(input: HoldoutValidationInput): HoldoutValidationVerdict {
  if (input.mode === "discovery") {
    return { allowed: true, stage: "discovery", reason: null };
  }

  if (!input.frozenRecipeHash) {
    return {
      allowed: false,
      stage: "discovery",
      reason: "Recipe is not frozen yet. Freeze the recipe before running held-out validation.",
    };
  }

  if (input.frozenRecipeHash !== input.recipeHash) {
    return {
      allowed: false,
      stage: "discovery",
      reason: `Recipe was edited after freezing (${input.frozenRecipeHash.slice(0, 8)} → ${input.recipeHash.slice(0, 8)}). Stage reset to discovery; re-freeze to validate.`,
    };
  }

  const validation = normalizeSessions(input.validationSessions);
  if (validation.length === 0) {
    return {
      allowed: false,
      stage: "discovery",
      reason: "Validation holdout is empty. Reserve at least one uninspected session for validation.",
    };
  }

  const discoverySet = new Set(normalizeSessions(input.discoverySessions));
  const discoveryOverlap = validation.filter((date) => discoverySet.has(date));
  if (discoveryOverlap.length > 0) {
    return {
      allowed: false,
      stage: "discovery",
      reason: `Validation holdout overlaps discovery session${discoveryOverlap.length === 1 ? "" : "s"} (${discoveryOverlap.join(", ")}). Keep discovery and validation splits disjoint.`,
    };
  }

  const inspectedSet = new Set(normalizeSessions(input.inspectedDiscoverySessions));
  const inspectedOverlap = validation.filter((date) => inspectedSet.has(date));
  if (inspectedOverlap.length > 0) {
    return {
      allowed: false,
      stage: "discovery",
      reason: `Validation holdout overlaps previously inspected discovery session${inspectedOverlap.length === 1 ? "" : "s"} (${inspectedOverlap.join(", ")}). Choose uninspected sessions for validation.`,
    };
  }

  return { allowed: true, stage: "validation", reason: null };
}

/** Locks the current recipe hash so the recipe can be tested on held-out validation sessions. */
export function freezeRecipeForValidation(state: HoldoutSplit, currentRecipeHash: string): HoldoutSplit {
  return {
    ...state,
    frozenRecipeHash: currentRecipeHash,
  };
}

/** Clears the frozen recipe lock and returns to discovery mode. */
export function unfreezeRecipe(state: HoldoutSplit): HoldoutSplit {
  return {
    ...state,
    mode: "discovery",
    frozenRecipeHash: null,
  };
}

/** Records session dates inspected during a discovery run so they cannot leak into validation later. */
export function recordInspectedDiscovery(state: HoldoutSplit, sessions: readonly string[]): HoldoutSplit {
  const merged = normalizeSessions([...state.inspectedDiscoverySessions, ...sessions]);
  return {
    ...state,
    inspectedDiscoverySessions: merged,
  };
}

/**
 * Automatically resets stage to "discovery" and clears frozenRecipeHash whenever
 * the current recipe hash diverges from the frozen hash.
 */
export function reconcileRecipeChange(state: HoldoutSplit, currentRecipeHash: string): HoldoutSplit {
  if (state.frozenRecipeHash === null) {
    return state.mode === "validation" ? { ...state, mode: "discovery" } : state;
  }
  if (state.frozenRecipeHash !== currentRecipeHash) {
    return {
      ...state,
      mode: "discovery",
      frozenRecipeHash: null,
    };
  }
  return state;
}

/** Updates the active research stage ("discovery" or "validation"). */
export function setHoldoutMode(state: HoldoutSplit, mode: HoldoutMode): HoldoutSplit {
  return { ...state, mode };
}

/**
 * Moves the chronological boundary between discovery (earliest) and validation (latest)
 * across the sorted session list, keeping the two sets disjoint.
 */
export function applyChronologicalCut(
  state: HoldoutSplit,
  sessions: readonly string[],
  discoveryCount: number,
): HoldoutSplit {
  const sorted = normalizeSessions(sessions);
  if (sorted.length < 2) {
    return {
      ...state,
      mode: "discovery",
      discoverySessions: sorted,
      validationSessions: [],
    };
  }
  const clampedCount = Math.max(1, Math.min(sorted.length - 1, Math.trunc(discoveryCount)));
  return {
    ...state,
    discoverySessions: sorted.slice(0, clampedCount),
    validationSessions: sorted.slice(clampedCount),
  };
}

/**
 * Builds a runner-safe ResearchRunPlan. Falls back to "discovery" if validation governance fails.
 */
export function buildResearchRunPlan(
  state: HoldoutSplit,
  recipeHash: string,
  priorTrialCount?: number,
): HoldoutResearchPlan {
  const reconciled = reconcileRecipeChange(state, recipeHash);
  const verdict = validateHoldoutRun({
    mode: reconciled.mode,
    recipeHash,
    frozenRecipeHash: reconciled.frozenRecipeHash,
    discoverySessions: reconciled.discoverySessions,
    validationSessions: reconciled.validationSessions,
    inspectedDiscoverySessions: reconciled.inspectedDiscoverySessions,
  });
  const discoverySessions = normalizeSessions(reconciled.discoverySessions);
  const validationSessions = normalizeSessions(reconciled.validationSessions);

  if (verdict.allowed && verdict.stage === "validation" && reconciled.frozenRecipeHash) {
    return {
      mode: "validation",
      frozenRecipeHash: reconciled.frozenRecipeHash,
      discoverySessions,
      validationSessions,
      priorTrialCount,
    };
  }

  return {
    mode: "discovery",
    discoverySessions,
    validationSessions,
    priorTrialCount,
  };
}
