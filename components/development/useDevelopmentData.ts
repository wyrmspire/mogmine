"use client";
import { useEffect, useMemo } from "react";
import { useAccounts, hydrateAccounts } from "@/lib/accounts-store";
import { hydrateDailyReviews, useDailyReviewsStore } from "@/lib/daily-review-store";
import type { WeekEvidenceData } from "@/lib/development-progress";
import { hydrateDrills, useDrills } from "@/lib/drills-store";
import { hydrateGoals, useGoalsStore } from "@/lib/goals-store";
import { hydrateJournalEntries, useJournalEntriesStore } from "@/lib/journal-entries-store";
import { hydrateWeekReviews, useWeekReviewsStore } from "@/lib/week-reviews-store";
import { hydratePlans, usePlansStore } from "@/lib/plans-store";
import { hydratePlaybooks, usePlaybooks } from "@/lib/playbooks-store";
import { hydratePracticeSessions, usePracticeSessionsStore } from "@/lib/practice-sessions-store";
import { hydrateJournal, useJournal } from "@/lib/store";

/** Hydrates and reads every store the Development screens draw progress and evidence from. */
export function useDevelopmentData() {
  useEffect(() => {
    hydrateGoals(); hydrateJournal(); hydrateAccounts(); hydrateDailyReviews(); hydrateDrills();
    hydratePracticeSessions(); hydratePlans(); hydratePlaybooks(); hydrateJournalEntries(); hydrateWeekReviews();
  }, []);
  const goals = useGoalsStore();
  const journal = useJournal();
  const accounts = useAccounts();
  const reviews = useDailyReviewsStore();
  const drills = useDrills();
  const sessions = usePracticeSessionsStore();
  const plans = usePlansStore();
  const entries = useJournalEntriesStore();
  const weekReviews = useWeekReviewsStore();
  const playbooks = usePlaybooks();
  const hydrated = goals.hydrated && journal.hydrated && accounts.hydrated && reviews.hydrated && drills.hydrated && sessions.hydrated && plans.hydrated && weekReviews.hydrated;
  const data = useMemo<WeekEvidenceData>(() => ({
    trades: journal.trades, accounts: accounts.accounts, reviews: reviews.reviews, drills: drills.records,
    passes: sessions.sessions, plans: plans.plans, journal: entries.items,
  }), [journal.trades, accounts.accounts, reviews.reviews, drills.records, sessions.sessions, plans.plans, entries.items]);
  return { hydrated, goals: goals.items, goalsSaved: goals.saved, weekReviews: weekReviews.items, data, playbooks: playbooks.playbooks, accounts: accounts.accounts };
}
