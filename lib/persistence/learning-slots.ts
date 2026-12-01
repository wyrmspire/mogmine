// W12: device slots for the learning-loop collections (one localStorage key each, whole list as the blob).
// Kept apart from local-adapter.ts to hold that file under the length target.
import { sanitizeJournalEntries, type JournalEntry } from "../journal-entries.ts";
import { sanitizeGoals, type Goal } from "../goals.ts";
import { sanitizeWeekReviews, type WeekReview } from "../week-reviews.ts";
import { sanitizeMemoryEntries, type MemoryEntry } from "../memory.ts";

interface ListSlot<T> {
  storageKey: string;
  read(blob: unknown): T[];
  write(blob: unknown, items: T[]): unknown;
  isArchived(item: T): boolean;
}

export const LEARNING_LOOP_SLOTS: { journal_entries: ListSlot<JournalEntry>; goals: ListSlot<Goal>; memories: ListSlot<MemoryEntry>; week_reviews: ListSlot<WeekReview> } = {
  journal_entries: {
    storageKey: "mogmine-journal-entries-v1", read: sanitizeJournalEntries, write: (_blob, items) => items,
    isArchived: (entry) => entry.archived === true,
  },
  goals: {
    storageKey: "mogmine-goals-v1", read: sanitizeGoals, write: (_blob, items) => items,
    isArchived: (goal) => goal.archived === true,
  },
  memories: {
    storageKey: "mogmine-memories-v1", read: sanitizeMemoryEntries, write: (_blob, items) => items,
    isArchived: (memory) => memory.archived === true,
  },
  week_reviews: {
    storageKey: "mogmine-week-reviews-v1", read: sanitizeWeekReviews, write: (_blob, items) => items,
    isArchived: (review) => review.archived === true,
  },
};
