// Counts a whole recipe search, not one recipe at a time. Every completed run belongs to one search ("family"): the
// open project, or else the shared open search. The family is recorded with the run and never on the recipe, so
// `recipeFingerprint` and the frozen-recipe checks cannot see it. Pure helpers plus one small device list; no React.
import type { PersistedRun, RunStorage } from "./persistence.ts";

export const SEARCH_STORE_KEY = "mogmine-strategy-lab-searches-v1";
/** The shared open search until the trader starts another. The number is when it began, so the newest one wins. */
export const FIRST_OPEN_SEARCH = "open:0";
const LEGACY = "legacy:";

/** One completed run, as small as the count needs. */
export interface RunCountEntry {
  runId: string;
  recipeId: string;
  /** `legacy:<recipeId>` for a run saved before searches were recorded. */
  familyId: string;
  /** Trading rules only. Runs saved before this existed carry the full recipe hash instead. */
  rulesHash: string;
  /** The running total stamped on that run. It keeps a count alive after older runs were dropped. */
  trial: number;
}

export interface SearchStore { open: string; entries: RunCountEntry[] }

/** What the runner needs to stamp a run with its place in the search. */
export interface SearchCount {
  familyId: string;
  priorRuns: number;
  priorRules: string[];
  /** False when the saved runs on the server could not be read, so only this device was counted. */
  complete: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 200 ? value : null);
const openedAt = (familyId: string): number => (/^open:\d{1,15}$/.test(familyId) ? Number(familyId.slice(5)) : -1);

/** Reads one run's count entry from its id, recipe id and `summary.data.research`. Null without both ids. */
export function countEntry(runId: unknown, recipeId: unknown, research: unknown): RunCountEntry | null {
  const run = text(runId);
  const recipe = text(recipeId);
  if (!run || !recipe) return null;
  const r = isObject(research) ? research : {};
  const trial = typeof r.trialCount === "number" && Number.isFinite(r.trialCount) ? Math.max(1, Math.trunc(r.trialCount)) : 1;
  return {
    runId: run, recipeId: recipe, familyId: text(r.familyId) ?? `${LEGACY}${recipe}`,
    rulesHash: text(r.rulesHash) ?? text(r.recipeHash) ?? "unknown", trial,
  };
}

export function entriesFromRuns(runs: readonly PersistedRun[]): RunCountEntry[] {
  return runs.flatMap((run) => countEntry(run.id, run.recipeId, run.summary.data.research) ?? []);
}

/** Union by run id. The first list wins, so a run is counted once wherever it was seen. */
export function mergeEntries(...lists: readonly (readonly RunCountEntry[])[]): RunCountEntry[] {
  const byId = new Map<string, RunCountEntry>();
  for (const entry of lists.flat()) if (!byId.has(entry.runId)) byId.set(entry.runId, entry);
  return [...byId.values()];
}

export function loadSearchStore(storage: RunStorage | null | undefined): SearchStore {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(SEARCH_STORE_KEY) ?? "null");
    if (!isObject(parsed)) return { open: FIRST_OPEN_SEARCH, entries: [] };
    const entries = (Array.isArray(parsed.entries) ? parsed.entries : []).flatMap((raw) =>
      isObject(raw) ? countEntry(raw.runId, raw.recipeId, { ...raw, trialCount: raw.trial }) ?? [] : []);
    const open = text(parsed.open);
    return { open: open && openedAt(open) >= 0 ? open : FIRST_OPEN_SEARCH, entries };
  } catch {
    return { open: FIRST_OPEN_SEARCH, entries: [] };
  }
}

/** False when the device refused the write. */
export function saveSearchStore(storage: RunStorage | null | undefined, store: SearchStore): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SEARCH_STORE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

/** The open search new recipes join: the latest one started here or seen on a saved run from another device. */
export function currentOpenSearch(store: SearchStore): string {
  return store.entries.reduce((best, entry) => (openedAt(entry.familyId) > openedAt(best) ? entry.familyId : best), store.open);
}

/** Starts a new open search. Every earlier run stays counted under its own search. */
export function startOpenSearch(store: SearchStore, now: number): SearchStore {
  return { ...store, open: `open:${Math.max(Math.trunc(now), openedAt(currentOpenSearch(store)) + 1)}` };
}

/** A recipe that has run stays in the search it ran in. Otherwise the project's search, or the open one. */
export function familyFor(store: SearchStore, recipeId: string, projectId: string | null): string {
  const ran = store.entries.filter((entry) => entry.recipeId === recipeId && !entry.familyId.startsWith(LEGACY));
  if (ran.length) return ran.reduce((first, entry) => (entry.trial < first.trial ? entry : first)).familyId;
  return projectId ?? currentOpenSearch(store);
}

/**
 * Runs and distinct ideas already in this recipe's search. Runs saved before searches were recorded count with the
 * search their recipe later joined. `rulesByRecipeHash` lets such a run match the same rules run again today.
 */
export function countSearch(store: SearchStore, recipeId: string, projectId: string | null, options: {
  complete: boolean; rulesByRecipeHash?: ReadonlyMap<string, string>;
}): SearchCount {
  const familyId = familyFor(store, recipeId, projectId);
  const own = store.entries.filter((entry) => entry.familyId === familyId);
  const members = new Set([recipeId, ...own.map((entry) => entry.recipeId)]);
  let priorRuns = own.length;
  const rules = new Set(own.map((entry) => entry.rulesHash));
  for (const member of members) {
    const old = store.entries.filter((entry) => entry.familyId === `${LEGACY}${member}`);
    priorRuns += Math.max(old.length, ...old.map((entry) => entry.trial));
    for (const entry of old) rules.add(options.rulesByRecipeHash?.get(entry.rulesHash) ?? entry.rulesHash);
  }
  priorRuns = Math.max(priorRuns, ...own.map((entry) => entry.trial));
  return { familyId, priorRuns, priorRules: [...rules], complete: options.complete };
}
