// W13: device store for week reviews, synced to `mogmine_week_reviews` (see persistence/collection-store.ts).
import { sanitizeWeekReview, type WeekReview } from "./week-reviews.ts";
import { createLocalCollectionStore } from "./persistence/collection-store.ts";

export const WEEK_REVIEWS_STORAGE_KEY = "mogmine-week-reviews-v1";
export type { WeekReview };

const store = createLocalCollectionStore<WeekReview>({ key: "week_reviews", storageKey: WEEK_REVIEWS_STORAGE_KEY, sanitize: sanitizeWeekReview });

export const hydrateWeekReviews = store.hydrate;
export const getWeekReviewsState = store.getState;
export const useWeekReviewsStore = store.useStore;
/** Insert or replace the review of a week (the id is derived from the week). Null when it did not pass validation. */
export const saveWeekReview = store.upsert;
export const archiveWeekReview = store.archive;
export const getWeekReviewsBackup = store.getBackup;
export const sanitizeWeekReviewsBackup = store.parseBackup;
export const restoreWeekReviews = store.restore;
export const setWeekReviewsSyncForTests = store.setSyncForTests;
