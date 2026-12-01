// W12: device store for journal entries, synced to `mogmine_journal_entries` (see persistence/collection-store.ts).
import { sanitizeJournalEntry, type JournalEntry } from "./journal-entries.ts";
import { createLocalCollectionStore } from "./persistence/collection-store.ts";

export const JOURNAL_ENTRIES_STORAGE_KEY = "mogmine-journal-entries-v1";
export type { JournalEntry };

const store = createLocalCollectionStore<JournalEntry>({ key: "journal_entries", storageKey: JOURNAL_ENTRIES_STORAGE_KEY, sanitize: sanitizeJournalEntry });

export const hydrateJournalEntries = store.hydrate;
export const getJournalEntriesState = store.getState;
export const useJournalEntriesStore = store.useStore;
/** Insert or replace one entry. Returns the stored entry, or null when it did not pass validation. */
export const saveJournalEntry = store.upsert;
export const archiveJournalEntry = store.archive;
export const getJournalEntriesBackup = store.getBackup;
export const sanitizeJournalEntriesBackup = store.parseBackup;
export const restoreJournalEntries = store.restore;
export const setJournalEntriesSyncForTests = store.setSyncForTests;
