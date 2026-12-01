"use client";

import { useEffect, useMemo, useState } from "react";
import { JournalComposer } from "@/components/journal/JournalComposer";
import { JournalTimelineItemCard } from "@/components/journal/JournalTimelineList";
import { draftFromEntry, JOURNAL_KIND_LABELS, JOURNAL_KIND_ORDER, newEntryScope } from "@/lib/journal-compose";
import { archiveJournalEntry, hydrateJournalEntries, saveJournalEntry, useJournalEntriesStore } from "@/lib/journal-entries-store";
import type { JournalEntryKind, JournalEntryWorkspace } from "@/lib/journal-entries";
import { linkCandidates } from "@/lib/journal-links";
import { buildJournalTimeline, filterJournalTimeline, type JournalWorkspace } from "@/lib/journal-timeline";
import { hydrateAccounts, useAccounts } from "@/lib/accounts-store";
import { usePrefs } from "@/lib/prefs";
import { usePlansStore, hydratePlans } from "@/lib/plans-store";
import { useJournal } from "@/lib/store";
import { useDailyReviewsStore, hydrateDailyReviews } from "@/lib/daily-review-store";
import { hydratePracticeSessions, usePracticeSessionsStore } from "@/lib/practice-sessions-store";
import { useResearchProjects } from "@/lib/strategy-lab/projects-store";
import { useLabPersistence } from "@/lib/strategy-lab/use-lab-persistence";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";

export function JournalScreen() {
  const journal = useJournal();
  const plans = usePlansStore();
  const reviews = useDailyReviewsStore();
  const practice = usePracticeSessionsStore();
  const accounts = useAccounts();
  const entries = useJournalEntriesStore();
  const prefs = usePrefs();
  const projectState = useResearchProjects(DEFAULT_OWNER_USER_ID);
  const lab = useLabPersistence({ getRecipes: () => ({ recipes: [] }), setRecipes: () => {} });
  const [workspaceFilter, setWorkspaceFilter] = useState<JournalWorkspace | "all">("all");
  const [kindFilter, setKindFilter] = useState<JournalEntryKind | "all">("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => { hydratePlans(); hydrateDailyReviews(); hydratePracticeSessions(); hydrateAccounts(); hydrateJournalEntries(); }, []);

  const all = useMemo(() => buildJournalTimeline({ plans: plans.plans, trades: journal.trades, practiceSessions: practice.sessions,
    reviews: reviews.reviews, accounts: accounts.accounts, entries: entries.items,
    projects: projectState?.ok ? projectState.value.projects : [], runs: lab.runs }),
    [plans.plans, journal.trades, practice.sessions, reviews.reviews, accounts.accounts, entries.items, projectState, lab.runs]);
  const items = useMemo(() => filterJournalTimeline(all, { workspace: workspaceFilter, entryKind: kindFilter }), [all, workspaceFilter, kindFilter]);
  const workspace: JournalEntryWorkspace = prefs.activeWorkspace ?? "trading";
  const scope = useMemo(() => newEntryScope(workspace, prefs, accounts.accounts, practice.sessions), [workspace, prefs, accounts.accounts, practice.sessions]);
  const candidates = useMemo(() => linkCandidates({ trades: journal.trades, plans: plans.plans, reviews: reviews.reviews, practiceSessions: practice.sessions }), [journal.trades, plans.plans, reviews.reviews, practice.sessions]);
  const editing = editingId ? entries.items.find((entry) => entry.id === editingId) : undefined;
  const save = async (entry: Parameters<typeof saveJournalEntry>[0]) => { const saved = await saveJournalEntry(entry); if (saved) setEditingId(null); return saved !== null; };

  return <div className="page"><div className="page-head"><div><span className="eyebrow">Journal</span><h1>Activity timeline</h1></div></div>
    <p className="muted">Write reflections and check-ins, and see your plans, trades, Practice work, Lab research and reviews in the order you did them.</p>
    <section className="specular-card card-pad space-y-2"><h2>{editing ? "Edit entry" : "Write an entry"}</h2>
      <JournalComposer key={editing?.id ?? "new"} existing={editing} initial={editing ? draftFromEntry(editing) : undefined} scope={scope}
        userId={DEFAULT_OWNER_USER_ID} candidates={candidates} onSave={save} onCancel={editing ? () => setEditingId(null) : undefined} />
    </section>
    <div className="journal-filters" role="group" aria-label="Timeline filters">
      <label className="field"><span>Workspace</span><select value={workspaceFilter} onChange={(e) => setWorkspaceFilter(e.target.value as JournalWorkspace | "all")}>
        <option value="all">All</option><option value="trading">Trading</option><option value="practice">Practice</option><option value="lab">Lab</option><option value="unassigned">Unassigned</option></select></label>
      <label className="field"><span>Entry kind</span><select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as JournalEntryKind | "all")}>
        <option value="all">All</option>{JOURNAL_KIND_ORDER.map((kind) => <option key={kind} value={kind}>{JOURNAL_KIND_LABELS[kind]}</option>)}</select></label>
    </div>
    {!items.length ? <section className="specular-card card-pad space-y-2"><h2>Your journal is quiet</h2><p className="muted">Entries, plans, trades, sessions, Lab runs, and daily reviews will appear here as you work.</p></section> :
      <ol className="space-y-3" aria-label="Journal activity">{items.map((item) => <JournalTimelineItemCard key={`${item.kind}:${item.record_id}`} item={item} onEdit={setEditingId} onArchive={(id) => { void archiveJournalEntry(id); }} />)}</ol>}
  </div>;
}
