"use client";

import { useEffect, useMemo } from "react";
import { buildJournalTimeline } from "@/lib/journal-timeline";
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
  const projectState = useResearchProjects(DEFAULT_OWNER_USER_ID);
  const lab = useLabPersistence({ getRecipes: () => ({ recipes: [] }), setRecipes: () => {} });
  useEffect(() => { hydratePlans(); hydrateDailyReviews(); hydratePracticeSessions(); }, []);
  const items = useMemo(() => buildJournalTimeline({ plans: plans.plans, trades: journal.trades,
    practiceSessions: practice.sessions, reviews: reviews.reviews,
    projects: projectState?.ok ? projectState.value.projects : [], runs: lab.runs }),
    [plans.plans, journal.trades, practice.sessions, reviews.reviews, projectState, lab.runs]);
  return <div className="page"><div className="page-head"><div><span className="eyebrow">Journal</span><h1>Activity timeline</h1></div></div>
    <p className="muted">A chronology of your canonical plans, trades, Practice work, Lab research, and reviews.</p>
    {!items.length ? <section className="specular-card card-pad space-y-2"><h2>Your journal is quiet</h2><p className="muted">Plans, trades, sessions, Lab runs, and daily reviews will appear here as you work.</p></section> :
      <ol className="space-y-3" aria-label="Journal activity">{items.map((item) => <li key={`${item.kind}:${item.record_id}`} className="specular-card card-pad space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="eyebrow">{item.workspace} · {item.kind.replaceAll("-", " ")}</span><time className="muted font-mono tabular-nums text-sm" dateTime={item.activity_at}>{new Date(item.activity_at).toLocaleString()}</time></div>
        <h2>{item.title}</h2><p className="muted">{item.summary}</p>
        <p className="muted text-sm">{item.account_id ? `Account ${item.account_id}` : item.project_id ? `Project ${item.project_id}` : "Workspace activity"}{item.market_at ? ` · Historical ${item.market_at.slice(0, 10)}` : ""}</p>
      </li>)}</ol>}
  </div>;
}
