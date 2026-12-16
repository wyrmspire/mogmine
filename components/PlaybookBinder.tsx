"use client";

// CD-3b: the binder (docs/23 §5.4).
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { PlaybookCard } from "./PlaybookCard";
import { PlaybookEvidenceStrip } from "./PlaybookEvidenceStrip";
import { useDrills } from "@/lib/drills-store";
import { formatR, formatRateWithCount } from "@/lib/format";
import { binderView, playbookSampleLine, playbookTileStats } from "@/lib/playbook-binder";
import { buildPlaybookEvidence } from "@/lib/playbook-evidence";
import type { PlaybookCardData } from "@/lib/playbook-card";
import { useAccounts } from "@/lib/accounts-store";
import { usePlaybooks } from "@/lib/playbooks-store";
import { usePrefs } from "@/lib/prefs";
import { runningStats } from "@/lib/selectors";
import type { SummaryStats } from "@/lib/selectors";
import { useJournal } from "@/lib/store";
import { usePracticeSessionsStore } from "@/lib/practice-sessions-store";
import { useLabPersistence } from "@/lib/strategy-lab/use-lab-persistence";
import { loadRecipeStore } from "@/lib/strategy-lab/recipes-store";
import { useResearchProjects } from "@/lib/strategy-lab/projects-store";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";
import { NO_SETUP_ID } from "@/lib/playbooks";
import { resolvePracticeSetup } from "@/lib/practice-setup";

function openEvidenceVersion(playbook: { version_history?: readonly { version: number }[] } | undefined): number | undefined {
  return playbook?.version_history?.length ? playbook.version_history[playbook.version_history.length - 1].version : undefined;
}

function tileStatsText(card: PlaybookCardData, summary: SummaryStats | undefined, shield: boolean): string {
  if (shield) return playbookTileStats(card, true);
  if (!summary || summary.pricedCount === 0) return playbookTileStats(card, false);
  const winRate = formatRateWithCount(summary.wins, summary.pricedCount);
  if (card.stats.belowMinimum) {
    return `${card.stats.trades} ${card.stats.trades === 1 ? "trade" : "trades"} · Win rate ${winRate}`;
  }
  return `Trades ${card.stats.trades} · Win rate ${winRate} · Avg R ${formatR(card.stats.avgR)}`;
}

export function PlaybookModeTabs({ active }: { active: "binder" | "lab" }) {
  return (
    <nav className="lab-mode" aria-label="Playbook views" data-guide="playbook-views">
      <Link href="/playbooks" aria-current={active === "binder" ? "page" : undefined} style={{ minHeight: 44 }}>Binder</Link>
      <Link href="/playbooks/lab" aria-current={active === "lab" ? "page" : undefined} style={{ minHeight: 44 }}>Lab</Link>
    </nav>
  );
}

export function PlaybookBinder() {
  return <Suspense fallback={<div className="page binder-page" role="status">Loading playbooks…</div>}><PlaybookBinderContent /></Suspense>;
}

function PlaybookBinderContent() {
  const router = useRouter();
  const params = useSearchParams();
  const journal = useJournal();
  const playbooks = usePlaybooks();
  const { records } = useDrills();
  const prefs = usePrefs();
  const accounts = useAccounts();
  const practice = usePracticeSessionsStore();
  const projectsState = useResearchProjects(DEFAULT_OWNER_USER_ID);
  const labPersistence = useLabPersistence({ getRecipes: () => loadRecipeStore(typeof window === "undefined" ? null : window.localStorage).store, setRecipes: () => {} });
  const [localId, setLocalId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const view = useMemo(
    () => binderView(playbooks.playbooks, journal.trades, records, now, { accounts: accounts.accounts, prefs }),
    [playbooks.playbooks, journal.trades, records, now, accounts.accounts, prefs],
  );
  const summaryByPlaybook = useMemo(() => {
    const stats = runningStats(journal.trades, now, { accounts: accounts.accounts, prefs });
    return new Map(stats.byPlaybook.map((item) => [item.playbookId, item]));
  }, [journal.trades, now, accounts.accounts, prefs]);
  const byId = useMemo(() => new Map(journal.trades.map((trade) => [trade.id, trade])), [journal.trades]);

  const requested = resolvePracticeSetup(params.getAll("setup"), playbooks);

  if (!journal.hydrated || !playbooks.hydrated) {
    return (
      <div className="page binder-page" role="status" aria-label="Loading playbooks…">
        <div className="page-head"><div><span className="eyebrow">Binder</span><h1>Loading…</h1></div></div>
        <div className="skeleton" style={{ height: 320 }} aria-hidden="true" />
      </div>
    );
  }

  if (requested.kind === "unavailable") {
    return (
      <div className="page binder-page">
        <PlaybookModeTabs active="binder" />
        <section className="specular-card card-pad" role="status">
          <h1>Setup unavailable</h1>
          <p>This setup is missing or archived. Choose an active playbook from the Binder.</p>
          <Link className="btn-secondary" href="/playbooks" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>All playbooks</Link>
        </section>
      </div>
    );
  }

  // Plain Binder tiles also include No Setup, which is viewable but never a practice target.
  const openId = requested.kind === "ready" ? requested.setup.id : localId;
  const open = openId ? view.cards.find((card) => card.playbook_id === openId) : undefined;
  const openPlaybook = openId ? playbooks.playbooks.find((p) => p.id === openId) : undefined;
  const openEvidence = openId
    ? buildPlaybookEvidence(openId, {
        trades: journal.trades,
        accounts: accounts.accounts,
        playbookVersion: openPlaybook?.version_history?.length
          ? openPlaybook.version_history[openPlaybook.version_history.length - 1].version
          : undefined,
        rOpts: { accounts: accounts.accounts, prefs },
        accountView: prefs.accountView,
        practiceSessions: practice.sessions,
        labRuns: projectsState?.ok ? projectsState.value.projects.flatMap((project) => project.playbook_id === openId &&
          (openPlaybook?.version_history?.length == null || project.playbook_version == null || project.playbook_version === openEvidenceVersion(openPlaybook))
          ? labPersistence.runs.filter((run) => project.pinned_run_ids.includes(run.id) && project.recipe_ids.includes(run.recipeId)).map((run) => ({
            playbookId: project.playbook_id ?? undefined, playbookVersion: project.playbook_version ?? undefined,
            matches: run.matches.length, sessions: run.summary.data.sessionsUsed.length,
            netR: run.matches.reduce((sum, match) => sum + match.outcome.resultR, 0),
            validated: run.summary.data.research?.mode === "validation",
          })) : []) : [],
      })
    : null;

  if (open) {
    return (
      <div className="page binder-page">
        <PlaybookModeTabs active="binder" />
        <div className="page-head">
          <div><span className="eyebrow">Binder</span><h1>{open.name}</h1></div>
          <button type="button" className="btn-secondary" onClick={() => requested.kind === "ready" ? router.replace("/playbooks") : setLocalId(null)} aria-label="Back to all playbooks in binder" style={{ minHeight: 44 }}>All playbooks</button>
        </div>
        {openPlaybook && !openPlaybook.archived && open.playbook_id !== NO_SETUP_ID && <Link
          className="btn-primary"
          href={`/practice?setup=${encodeURIComponent(open.playbook_id)}`}
          style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}
        >
          Practice this setup
        </Link>}
        {openEvidence && <PlaybookEvidenceStrip evidence={openEvidence} />}
        <PlaybookCard data={open} example={open.example ? byId.get(open.example.trade_id) : undefined} shield={prefs.shield} zone={prefs.timeZone} />
      </div>
    );
  }

  return (
    <div className="page binder-page">
      <PlaybookModeTabs active="binder" />
      <div className="page-head">
        <div><span className="eyebrow">Binder</span><h1>Playbooks</h1><p>Each setup, its best example and how it has gone.</p></div>
        <Link className="btn-secondary" href="/tune#playbooks" aria-label="Edit playbooks in Tune" data-guide="playbook-edit" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>Edit playbooks</Link>
      </div>
      {view.cards.length ? (
        <ul className="binder-grid" data-guide="playbook-grid">
          {view.cards.map((card) => {
            const tileStats = tileStatsText(card, summaryByPlaybook.get(card.playbook_id), prefs.shield);
            return (
            <li key={card.playbook_id}>
              <button
                type="button"
                className="specular-card binder-tile"
                onClick={() => setLocalId(card.playbook_id)}
                aria-label={`View ${card.name} playbook: ${card.rules.length} ${card.rules.length === 1 ? "rule" : "rules"}, ${tileStats}, ${playbookSampleLine(card)}`}
              >
                <span className="eyebrow" aria-hidden="true">Playbook</span>
                <b>{card.name}</b>
                <span className="num muted">{card.rules.length} {card.rules.length === 1 ? "rule" : "rules"}</span>
                <span className={`num binder-tile-stats${prefs.shield ? " muted" : ""}`}>{tileStats}</span>
                <span className="num muted binder-tile-foot">{playbookSampleLine(card)}</span>
              </button>
            </li>
            );
          })}
        </ul>
      ) : (
        <div className="specular-card empty-state">
          <h3>No active playbooks</h3>
          <p>Add a setup and its rules in Tune.</p>
          <div className="actions"><Link className="btn-secondary" href="/tune#playbooks" aria-label="Open Tune to add playbooks" style={{ minHeight: 44, display: "inline-flex", alignItems: "center" }}>Open Tune</Link></div>
        </div>
      )}
      {view.archived > 0 && <p className="muted binder-archived num">{view.archived} archived {view.archived === 1 ? "playbook" : "playbooks"} not shown.</p>}
    </div>
  );
}
