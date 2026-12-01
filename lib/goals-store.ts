// W12: device store for goals, synced to `mogmine_goals` (see persistence/collection-store.ts).
import { sanitizeGoal, type Goal } from "./goals.ts";
import { createLocalCollectionStore } from "./persistence/collection-store.ts";

export const GOALS_STORAGE_KEY = "mogmine-goals-v1";
export type { Goal };

const store = createLocalCollectionStore<Goal>({ key: "goals", storageKey: GOALS_STORAGE_KEY, sanitize: sanitizeGoal });

export const hydrateGoals = store.hydrate;
export const getGoalsState = store.getState;
export const useGoalsStore = store.useStore;
/** Insert or replace one goal. Returns the stored goal, or null when it did not pass validation. */
export const saveGoal = store.upsert;
export const archiveGoal = store.archive;
export const getGoalsBackup = store.getBackup;
export const sanitizeGoalsBackup = store.parseBackup;
export const restoreGoals = store.restore;
export const setGoalsSyncForTests = store.setSyncForTests;
