"use client";

import type { Prefs } from "@/lib/prefs";
import { setPrefs } from "@/lib/prefs";
import { buildBackup, restoreJournalBackup } from "@/lib/store";
import type { ParseBackupResult } from "@/lib/store";
import type { TradeRecord } from "@/lib/trades";
import { getChallengesBackup, restoreChallenges } from "@/lib/challenge-store";
import { getMoodBackup, restoreMood } from "@/lib/mood-store";
import { getAccountsBackup, getAccountsState, restoreAccounts } from "@/lib/accounts-store";
import { getPlaybooksBackup, restorePlaybooks } from "@/lib/playbooks-store";
import { getTagRegistryBackup, restoreTagRegistry } from "@/lib/tag-registry-store";
import { getPlansBackup, restorePlans } from "@/lib/plans-store";
import { getDrillsBackup, restoreDrills } from "@/lib/drills-store";
import { getCallsBackup, restoreCalls } from "@/lib/calls-store";
import { getDailyReviewsBackup, restoreDailyReviews } from "@/lib/daily-review-store";
import { getPracticeSessionsBackup, restorePracticeSessions } from "@/lib/practice-sessions-store";
import { getLabProjectsBackup, restoreLabProjects } from "@/lib/strategy-lab/projects-store";
import { getJournalEntriesBackup, restoreJournalEntries } from "@/lib/journal-entries-store";
import { getGoalsBackup, restoreGoals } from "@/lib/goals-store";
import { getWeekReviewsBackup, restoreWeekReviews } from "@/lib/week-reviews-store";
import { getMemoriesBackup, restoreMemories } from "@/lib/memories-store";

export type ParsedBackup = Extract<ParseBackupResult, { ok: true }>;

export function exportDeviceBackup(trades: TradeRecord[], prefs: Prefs, quarantined: unknown[]) {
  const payload = buildBackup(
    trades,
    prefs,
    getMoodBackup(),
    getAccountsBackup(),
    getChallengesBackup(),
    getPlaybooksBackup(),
    getPlansBackup(),
    getDrillsBackup(),
    getCallsBackup(),
    getDailyReviewsBackup(),
    getTagRegistryBackup(),
    quarantined,
    getPracticeSessionsBackup(),
    getLabProjectsBackup(),
    getJournalEntriesBackup(),
    getGoalsBackup(),
    getMemoriesBackup(),
    getWeekReviewsBackup(),
  );
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `mogmine-journal-backup-${payload.exportedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function applyDeviceBackupRestore(pending: ParsedBackup): boolean {
  if (!restoreJournalBackup(pending.trades, pending.quarantined)) return false;
  if (pending.prefs) setPrefs(pending.prefs);
  // An older backup has no mood, playbook, tag, plan, drill, call, or review data: keep what this device has rather than wipe it.
  if (pending.mood) restoreMood(pending.mood);
  if (pending.accounts) restoreAccounts(pending.accounts);
  if (pending.challenges || !pending.quarantined?.length) restoreChallenges(pending.challenges);
  if (pending.playbooks) restorePlaybooks(pending.playbooks);
  if (pending.tag_registry) restoreTagRegistry(pending.tag_registry);
  if (pending.plans) restorePlans(pending.plans);
  if (pending.drills) restoreDrills(pending.drills);
  if (pending.calls) restoreCalls(pending.calls);
  if (pending.daily_reviews) restoreDailyReviews(pending.daily_reviews);
  // After accounts: a pass is restored only onto a same-owner Practice account (B5 contract).
  if (pending.practice_sessions) void restorePracticeSessions(pending.practice_sessions, getAccountsState().accounts);
  if (pending.lab_projects) restoreLabProjects(pending.lab_projects);
  // After accounts: learning-loop records may reference accounts, sessions and playbooks restored above.
  if (pending.journal_entries) void restoreJournalEntries(pending.journal_entries);
  if (pending.goals) void restoreGoals(pending.goals);
  if (pending.week_reviews) void restoreWeekReviews(pending.week_reviews);
  if (pending.memories) void restoreMemories(pending.memories);
  return true;
}

export function JournalBackupActions({
  disabled,
  onDownload,
  onImport,
}: {
  disabled: boolean;
  onDownload: () => void;
  onImport: () => void;
}) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="btn-primary" style={{ minHeight: 44, minWidth: 44 }} onClick={onDownload} disabled={disabled}>
          Download backup
        </button>
        <button type="button" className="btn-secondary" style={{ minHeight: 44, minWidth: 44 }} onClick={onImport} disabled={disabled}>
          Restore from file
        </button>
    </div>
  );
}
