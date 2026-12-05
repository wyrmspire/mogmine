"use client";
// Client read of the attention counts (Wave 25 Lane E). Reads the already-hydrated
// device stores, applies the same account-view filter the old Review badge used, and
// folds in the archive warning signals from the status endpoint ArchiveStatusCard
// reads. Counts are null until their store hydrates — a null count renders no bubble.
import { useEffect, useMemo, useState } from "react";
import { filterToAccountView } from "@/lib/account-view";
import { useAccounts } from "@/lib/accounts-store";
import { archiveWarningSignals, computeAttentionCounts, type ArchiveWarningSource, type AttentionCounts } from "@/lib/attention-counts";
import { useDailyReviewsStore } from "@/lib/daily-review-store";
import { useMemoriesStore } from "@/lib/memories-store";
import { usePlansStore } from "@/lib/plans-store";
import { usePrefs } from "@/lib/prefs";
import { sessionDate } from "@/lib/session";
import { useJournal } from "@/lib/store";

// One archive-status read per page load, shared by every consumer of this hook
// (AppShell and SectionNav mount together on section pages).
let archiveStatusRead: Promise<ArchiveWarningSource | null> | null = null;
function readArchiveStatus(): Promise<ArchiveWarningSource | null> {
  if (!archiveStatusRead) {
    archiveStatusRead = fetch("/api/market-data/status", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<ArchiveWarningSource>) : null))
      .catch(() => null);
  }
  return archiveStatusRead;
}

export function useAttentionCounts(): AttentionCounts {
  const journal = useJournal();
  const accounts = useAccounts();
  const prefs = usePrefs();
  const plansStore = usePlansStore();
  const reviewsStore = useDailyReviewsStore();
  const memoriesStore = useMemoriesStore();
  const [systemWarnings, setSystemWarnings] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    // Deferred like ArchiveStatusCard's load: state is only set after the effect body returns.
    const timer = window.setTimeout(() => { if (live) setNowMs(Date.now()); }, 0);
    void readArchiveStatus().then((status) => {
      if (live) setSystemWarnings(status ? archiveWarningSignals(status).length : null);
    });
    return () => { live = false; window.clearTimeout(timer); };
  }, []);

  const view = prefs.accountView ?? "real";
  // Until the clock is read, the date-based counts stay unknown (null renders no bubble)
  // rather than briefly computing against a wrong "today".
  const dated = nowMs !== null;
  return useMemo(() => computeAttentionCounts({
    memories: memoriesStore.hydrated ? memoriesStore.items : null,
    trades: dated && journal.hydrated ? filterToAccountView(journal.trades, accounts.accounts, view) : null,
    plans: dated && plansStore.hydrated ? filterToAccountView(plansStore.plans.map((p) => ({ ...p, account_id: p.account_id ?? null })), accounts.accounts, view) : null,
    dailyReviews: dated && reviewsStore.hydrated ? filterToAccountView(reviewsStore.reviews, accounts.accounts, view) : null,
    systemWarnings,
    currentSessionDate: dated ? sessionDate(nowMs) : "",
  }), [accounts.accounts, dated, journal.hydrated, journal.trades, memoriesStore.hydrated, memoriesStore.items, nowMs, plansStore.hydrated, plansStore.plans, reviewsStore.hydrated, reviewsStore.reviews, systemWarnings, view]);
}
