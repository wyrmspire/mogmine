// W12: device store for memory entries, synced to `mogmine_memories` (see persistence/collection-store.ts).
// The trader confirms, rejects and supersedes here; agents only ever propose candidates through the API.
import { sanitizeMemoryEntry, type MemoryEntry } from "./memory.ts";
import { createLocalCollectionStore } from "./persistence/collection-store.ts";

export const MEMORIES_STORAGE_KEY = "mogmine-memories-v1";
export type { MemoryEntry };

const store = createLocalCollectionStore<MemoryEntry>({ key: "memories", storageKey: MEMORIES_STORAGE_KEY, sanitize: sanitizeMemoryEntry });

export const hydrateMemories = store.hydrate;
export const getMemoriesState = store.getState;
export const useMemoriesStore = store.useStore;
/** Insert or replace one entry. Returns the stored entry, or null when it did not pass validation. */
export const saveMemory = store.upsert;
export const archiveMemory = store.archive;
export const getMemoriesBackup = store.getBackup;
export const sanitizeMemoriesBackup = store.parseBackup;
export const restoreMemories = store.restore;
export const setMemoriesSyncForTests = store.setSyncForTests;
