"use client";

import { useEffect, useState } from "react";
import { StrategyLabRecipes } from "@/components/StrategyLabRecipes";
import {
  StrategyLabEmptyArchive,
  StrategyLabEmptyRecipes,
  StrategyLabOfflineNotice,
} from "@/components/StrategyLabStates";
import type { Playbook } from "@/lib/playbooks";
import { exportRecipesJson, importRecipesJson, type RecipeStore } from "@/lib/strategy-lab/recipes-store";

export type LabTab = "mark" | "recipes" | "runs";

const TABS: readonly { id: LabTab; label: string }[] = [
  { id: "mark", label: "Mark" },
  { id: "recipes", label: "Recipes" },
  { id: "runs", label: "Runs" },
];

export type ArchiveJob =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; sessionsLoaded: number; totalAvailable: number; barsImported: number; dateRange: { from: string; to: string } | null }
  | { status: "unconfigured"; detail: string }
  | { status: "error"; detail: string };

interface StrategyLabHeaderProps {
  tab: LabTab;
  onTabChange: (tab: LabTab) => void;
  archiveJob: ArchiveJob;
  onLoadArchive: () => void;
  notice: string | null;
}

/** View switcher, MES 1m archive status/sync banner, and offline/empty/status notices. */
export function StrategyLabHeader({ tab, onTabChange, archiveJob, onLoadArchive, notice }: StrategyLabHeaderProps) {
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const updateOnlineState = () => setIsOnline(window.navigator.onLine);
    updateOnlineState();
    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);
    return () => {
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
    };
  }, []);

  const archiveIsEmpty = archiveJob.status === "loaded" && archiveJob.sessionsLoaded === 0;

  return (
    <>
      <nav className="sl-seg sl-tabs" aria-label="Strategy Lab views">
        {TABS.map((item) => (
          <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => onTabChange(item.id)}>
            {item.label}
          </button>
        ))}
      </nav>

      <section className="sl-archive" aria-label="MES 1m archive">
        <div className="sl-archive__meta">
          <span className="sl-archive__pill" data-tone={archiveJob.status}>
            {archiveJob.status === "loaded"
              ? `${archiveJob.sessionsLoaded}/${archiveJob.totalAvailable} sess · ${archiveJob.dateRange ? `${archiveJob.dateRange.from}–${archiveJob.dateRange.to}` : "empty"}`
              : archiveJob.status === "loading" ? "Loading MES archive…"
                : archiveJob.status === "unconfigured" ? "Archive unavailable (local)"
                  : archiveJob.status === "error" ? "Archive load failed" : "MES Archive: ready"}
          </span>
          {archiveJob.status === "loaded" ? <span className="sl-row-note">{archiveJob.barsImported.toLocaleString()} bars cached</span>
            : archiveJob.status === "unconfigured" || archiveJob.status === "error" ? <span className="sl-row-note">{archiveJob.detail}</span> : null}
        </div>
        <button type="button" className="sl-btn sl-archive__btn" disabled={archiveJob.status === "loading"} onClick={onLoadArchive}>
          {archiveJob.status === "loading" ? "Loading…" : archiveJob.status === "loaded" ? "Reload MES Archive" : "Load MES Archive"}
        </button>
      </section>

      {!isOnline ? <StrategyLabOfflineNotice /> : null}
      {archiveIsEmpty ? <StrategyLabEmptyArchive onLoad={onLoadArchive} /> : null}

      {notice ? <p className="sl-notice" role="status">{notice}</p> : null}
    </>
  );
}

interface StrategyLabLibraryBarProps {
  recipeStore: RecipeStore;
  recipesCount: number;
  playbookId: string | null;
  playbooks: readonly Playbook[];
  lastRuns: Readonly<Record<string, string>>;
  onPlaybookChange: (playbookId: string | null) => void;
  onNew: () => void;
  onOpen: (recipeId: string) => void;
  onLoadStarter: () => void;
  onImportStore: (store: RecipeStore) => void;
  onNotice: (message: string) => void;
}

/** Playbook filter, saved recipes library list, empty state, and JSON backup import/export bar. */
export function StrategyLabLibraryBar({
  recipeStore,
  recipesCount,
  playbookId,
  playbooks,
  lastRuns,
  onPlaybookChange,
  onNew,
  onOpen,
  onLoadStarter,
  onImportStore,
  onNotice,
}: StrategyLabLibraryBarProps) {
  const [backupText, setBackupText] = useState("");
  const selectedPlaybook = playbooks.find((pb) => pb.id === playbookId) ?? null;

  return (
    <div className="sl-result">
      <div className="sl-field">
        <label className="sl-label" htmlFor="sl-recipes-playbook">Playbook filter</label>
        <select id="sl-recipes-playbook" className="sl-input" value={playbookId ?? ""} onChange={(e) => onPlaybookChange(e.target.value || null)}>
          <option value="">All recipes</option>
          {playbooks.map((pb) => <option key={pb.id} value={pb.id}>{pb.name}</option>)}
        </select>
      </div>
      <StrategyLabRecipes
        store={recipeStore}
        playbookId={playbookId}
        playbookName={selectedPlaybook?.name}
        lastRuns={lastRuns}
        onNew={onNew}
        onOpen={onOpen}
        onLoadStarter={onLoadStarter}
      />
      {recipesCount === 0 ? <StrategyLabEmptyRecipes /> : null}
      <details className="sl-group">
        <summary><span>Backup JSON</span></summary>
        <div className="sl-form" style={{ paddingBottom: 8 }}>
          <textarea
            className="sl-input"
            rows={5}
            aria-label="Recipes backup JSON"
            value={backupText}
            placeholder='Export or paste { "recipes": [...] }'
            onChange={(e) => setBackupText(e.target.value)}
          />
          <div className="sl-actions">
            <button type="button" className="sl-btn sl-btn--block" onClick={() => setBackupText(exportRecipesJson(recipeStore))}>
              Export JSON
            </button>
            <button
              type="button"
              className="sl-btn sl-btn--block"
              onClick={() => {
                const parsed = importRecipesJson(backupText);
                if (parsed.error) { onNotice(parsed.error); return; }
                onImportStore(parsed.store);
                onNotice(`Imported ${parsed.store.recipes.length} recipe version(s).`);
              }}
            >
              Import JSON
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}
