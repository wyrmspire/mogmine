"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { StrategyLabHeader, StrategyLabLibraryBar, type ArchiveJob, type LabTab } from "@/components/StrategyLabHeader";
import { StrategyLabHoldoutCard } from "@/components/StrategyLabHoldoutCard";
import { StrategyLabMark, seedFromTrade, type MarkSeed } from "@/components/StrategyLabMark";
import { StrategyLabRecipeEditor } from "@/components/StrategyLabRecipeEditor";
import { StrategyLabResults } from "@/components/StrategyLabResults";
import { StrategyLabOverlay } from "@/components/StrategyLabOverlay";
import { newProjectId, StrategyLabProjectBar, StrategyLabProjectRuns, useLabProject, type StrategyLabWorkspaceProps } from "@/components/StrategyLabProjectBar";
import { StrategyLabRunError, StrategyLabRunLoading } from "@/components/StrategyLabStates";
import { hydrateAccounts, useAccounts } from "@/lib/accounts-store";
import { activePlaybooks, hydratePlaybooks, usePlaybooks } from "@/lib/playbooks-store";
import { hydratePrefs, usePrefs } from "@/lib/prefs";
import { sessionDate } from "@/lib/session";
import { hydrateJournal, useJournal } from "@/lib/store";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";
import { loadBarSeries, recentSessionDates } from "@/lib/strategy-lab/bars";
import { DEFAULT_ARCHIVE_SESSIONS, fetchAndImportMesArchive } from "@/lib/strategy-lab/archive-loader";
import { loadStarterRecipesIntoStore } from "@/lib/strategy-lab/starter-recipe";
import { markTimeUtc, rSizeBasis, type CardMark, type CardRSize } from "@/lib/strategy-lab/context-card";
import { overlayRecipe } from "@/lib/strategy-lab/overlay";
import { labRSize } from "@/lib/strategy-lab/r";
import { draftFromRecipe, type Draft } from "@/lib/strategy-lab/recipe-draft";
import { findRecipe, latestRecipes, loadRecipeStore, saveRecipe, saveRecipeStore, type RecipeStore } from "@/lib/strategy-lab/recipes-store";
import { markSeedFromBar, runSummaryLine, skillSliceLabel } from "@/lib/strategy-lab/results-view";
import { toPersistedRun } from "@/lib/strategy-lab/persistence";
import { attachProjectHoldout, attachProjectRecipes, attachProjectRun, projectHoldout } from "@/lib/strategy-lab/projects";
import {
  buildResearchRunPlan, computeDefaultHoldoutSplit, normalizeSessions, reconcileRecipeChange, recordInspectedDiscovery, unfreezeRecipe, type HoldoutSplit,
} from "@/lib/strategy-lab/holdout";
import { recipeFingerprint, runRecipe } from "@/lib/strategy-lab/runner";
import { findSimilarRecipe } from "@/lib/strategy-lab/similar";
import { mergeRecipeStores, persistedLastRuns, runsCoverVersion, topUpOnLabOpen, useLabPersistence } from "@/lib/strategy-lab/use-lab-persistence";
import type { BarSeries, Recipe, RunResult } from "@/lib/strategy-lab/types";
const RUN_SESSIONS = 22;
const LIMITS_TEXT =
  "1-minute history: about the last 30 days (Yahoo). Older sessions are skipped. Volume baselines use at most ~20 sessions. No news filter. Δ is a proxy.";
const SERVER_STORE: RecipeStore = { recipes: [] };
let clientStore: RecipeStore | null = null;
const storeListeners = new Set<() => void>();
function subscribeRecipeStore(listener: () => void) {
  storeListeners.add(listener);
  return () => { storeListeners.delete(listener); };
}

function getClientRecipeStore(): RecipeStore {
  if (clientStore === null && typeof window !== "undefined") {
    try { clientStore = loadRecipeStore(window.localStorage).store; } catch { clientStore = SERVER_STORE; }
  }
  return clientStore ?? SERVER_STORE;
}

function setClientRecipeStore(next: RecipeStore) {
  clientStore = next;
  if (typeof window !== "undefined") {
    try { saveRecipeStore(window.localStorage, next); } catch { /* in-memory session continues */ }
  }
  storeListeners.forEach((listener) => listener());
}

interface StoredRun {
  recipe: Recipe;
  series: BarSeries;
  result: RunResult;
  accountName: string | null;
}

type RunJob =
  | { status: "idle" }
  | { status: "loading"; recipe: Recipe; anchorDate: string; done: number; total: number }
  | { status: "error"; recipe: Recipe; anchorDate: string; message: string };

type EditorTarget =
  | { mode: "closed" }
  | { mode: "edit"; key: string; recipeId: string | null; initialDraft?: Draft | null; reasons?: readonly string[]; anchorDate?: string };
const CLOSED_EDITOR: EditorTarget = { mode: "closed" };

export type { StrategyLabWorkspaceProps } from "@/components/StrategyLabProjectBar";
export function StrategyLabWorkspace(props: StrategyLabWorkspaceProps) {
  const searchParams = useSearchParams();
  const playbookParam = searchParams.get("playbook");
  const tradeParam = searchParams.get("trade");
  const ownerId = props.ownerId ?? DEFAULT_OWNER_USER_ID;
  return <ProjectWorkspace key={JSON.stringify([ownerId, playbookParam, tradeParam])} {...{ ownerId, props, playbookParam, tradeParam }} />;
}

function ProjectWorkspace({ ownerId, props, playbookParam, tradeParam }: {
  ownerId: string; props: StrategyLabWorkspaceProps; playbookParam: string | null; tradeParam: string | null;
}) {
  const lab = useLabProject(ownerId, props, Boolean(playbookParam || tradeParam));
  useEffect(() => {
    hydratePrefs();
    hydrateAccounts();
    hydratePlaybooks();
    hydrateJournal();
    void topUpOnLabOpen();
  }, []);
  const persistence = useLabPersistence({ getRecipes: getClientRecipeStore, setRecipes: setClientRecipeStore });
  return <LabWorkspace key={lab.project?.id ?? ""} {...{ lab, persistence, playbookParam, tradeParam }} />;
}

function LabWorkspace({ lab, persistence, playbookParam, tradeParam }: {
  lab: ReturnType<typeof useLabProject>; persistence: ReturnType<typeof useLabPersistence>; playbookParam: string | null; tradeParam: string | null;
}) {
  const { project } = lab;
  const recipeStore = useSyncExternalStore(subscribeRecipeStore, getClientRecipeStore, () => SERVER_STORE);
  const accountStore = useAccounts();
  const playbooksStore = usePlaybooks();
  const journal = useJournal();
  const prefs = usePrefs();
  const [freeTab, setFreeTab] = useState<LabTab>("mark");
  const tab = project?.resume.tab ?? freeTab;
  const setTab = (tab: LabTab) => project ? lab.update((current) => ({ ...current, resume: { ...current.resume, tab } })) : setFreeTab(tab);
  const [userPlaybookId, setUserPlaybookId] = useState<string | null | undefined>(undefined);
  const [accountId, setAccountId] = useState("");
  const [userSeed, setUserSeed] = useState<MarkSeed | null>(null);
  const [localEditor, setEditor] = useState<EditorTarget>(CLOSED_EDITOR);
  const recipeId = project?.resume.recipeId;
  const editor: EditorTarget = !project || (localEditor.mode === "edit" && (!localEditor.recipeId || localEditor.initialDraft || localEditor.recipeId === recipeId))
    ? localEditor : recipeId ? { mode: "edit" as const, key: `resume-${recipeId}`, recipeId } : CLOSED_EDITOR;
  const [runsById, setRunsById] = useState<Record<string, StoredRun>>({});
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runJob, setRunJob] = useState<RunJob>({ status: "idle" });
  const running = useRef(false);
  const [archiveJob, setArchiveJob] = useState<ArchiveJob>({ status: "idle" });
  const [includeSamples, setIncludeSamples] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fallbackToday] = useState(() => sessionDate(Date.now()));
  const [freeHoldout, setFreeHoldout] = useState<HoldoutSplit>(() => computeDefaultHoldoutSplit(recentSessionDates(fallbackToday, RUN_SESSIONS)));
  const holdout = project ? projectHoldout(project) : freeHoldout;
  const setHoldout = (next: HoldoutSplit) => project ? lab.update((current) => attachProjectHoldout(current, next)) : setFreeHoldout(next);
  const paramTrade = !project && tradeParam ? journal.trades.find((t) => t.id === tradeParam) ?? null : null;
  const paramSeed = paramTrade ? seedFromTrade(paramTrade) : null;
  const activeSeed = userSeed ?? paramSeed;
  const playbookId = userPlaybookId !== undefined ? userPlaybookId : project ? project.playbook_id : (playbookParam || paramTrade?.playbook_id || null);
  const accounts = accountStore.accounts.filter((a) => !a.archived);
  const playbooks = activePlaybooks(playbooksStore.playbooks, playbookId);
  const effectiveAccountId = project ? project.r_basis_account_id ?? "" : accountId || activeSeed?.accountId || "";
  const selectedAccount = accounts.find((a) => a.id === effectiveAccountId) ?? null;
  const rSize = project ? { usd: project.r_size_cents / 100, source: project.r_basis_account_id ? "account" as const : "default" as const }
    : labRSize(selectedAccount?.id ?? null, accounts, prefs);
  const cardRSize: CardRSize = { usd: rSize.usd, source: rSize.source, accountName: selectedAccount?.name ?? null };
  const basisLabel = rSizeBasis(cardRSize, prefs.shield);
  function changeAccount(id: string) {
    if (!project) { setAccountId(id); return; }
    const basis = labRSize(id || null, accounts, prefs);
    const account = basis.source === "account" ? id : null;
    const cents = Math.round(basis.usd * 100);
    lab.update((current) => current.r_basis_account_id === account && current.r_size_cents === cents ? current
      : { ...attachProjectHoldout(current, unfreezeRecipe(projectHoldout(current))), r_basis_account_id: account, r_size_cents: cents });
  }
  const archiveAnchor = archiveJob.status === "loaded" && archiveJob.dateRange ? archiveJob.dateRange.to : undefined;
  const runSessionCount = archiveJob.status === "loaded" ? Math.max(RUN_SESSIONS, archiveJob.sessionsLoaded) : RUN_SESSIONS;
  const projectDates = normalizeSessions([...holdout.discoverySessions, ...holdout.validationSessions]);
  const candidateDates = (anchor?: string) => project && projectDates.length && !anchor && !archiveAnchor
    ? projectDates : recentSessionDates(anchor ?? archiveAnchor ?? fallbackToday, runSessionCount);

  function rememberRecipe(recipeId: string | null, tab?: LabTab, hash?: string) {
    lab.update((current) => ({
      ...attachProjectRecipes(hash ? attachProjectHoldout(current, reconcileRecipeChange(projectHoldout(current), hash)) : current, recipeId ? [recipeId] : []),
      resume: { ...current.resume, recipeId, tab: tab ?? current.resume.tab },
    }));
  }
  async function handleLoadArchive() {
    setArchiveJob({ status: "loading" });
    const res = await fetchAndImportMesArchive(DEFAULT_ARCHIVE_SESSIONS);
    if (!res.ok) {
      setArchiveJob({ status: res.reason === "unconfigured" ? "unconfigured" : "error", detail: res.detail });
      return;
    }
    setArchiveJob({ status: "loaded", sessionsLoaded: res.payload.sessionsLoaded, totalAvailable: res.payload.totalAvailableSessions, barsImported: res.summary.barsImported, dateRange: res.summary.dateRange });
  }
  function handleLoadStarter() {
    const { store, added } = loadStarterRecipesIntoStore(recipeStore, playbookId);
    if (!added.length) return;
    setClientRecipeStore(store);
    persistence.persistRecipes(added);
    lab.update((current) => attachProjectRecipes(current, added.map((recipe) => recipe.id)));
    setNotice(`Loaded ${added.length} starter MES recipe${added.length === 1 ? "" : "s"}.`);
  }
  async function executeRun(recipe: Recipe, anchorDate = archiveAnchor ?? sessionDate(new Date().getTime())) {
    if (running.current) return;
    running.current = true;
    setTab("runs");
    setNotice(null);
    const dates = project && projectDates.length ? projectDates : recentSessionDates(anchorDate, runSessionCount);
    setRunJob({ status: "loading", recipe, anchorDate, done: 0, total: dates.length });
    try {
      const loaded = await loadBarSeries(dates, {
        onProgress: (done, total) => setRunJob((prev) => (prev.status === "loading" ? { ...prev, done, total } : prev)),
      });
      if (loaded.loads.every((l) => l.status !== "loaded")) {
        setRunJob({ status: "error", recipe, anchorDate, message: "Could not load bars, retry" });
        return;
      }
      const runAcct = !project && recipe.account.accountId
        ? accounts.find((a) => a.id === recipe.account.accountId) ?? selectedAccount
        : selectedAccount;
      const runR = project ? rSize : labRSize(runAcct?.id ?? null, accounts, prefs);
      const search = await persistence.countSearch(recipe, project?.id ?? null, recipeStore.recipes);
      const hash = recipeFingerprint(recipe);
      const researchPlan = { ...buildResearchRunPlan(holdout, hash, search.priorRuns), search };
      const result = runRecipe(recipe, loaded.series, {
        rSizeUsd: runR.usd,
        rSizeSource: runR.source,
        accountName: runAcct?.name ?? null,
        trades: journal.trades,
        includeSamples,
        research: researchPlan,
      });
      const wasDiscovery = result.data.research?.mode === "discovery";
      const inspect = (split: HoldoutSplit) => recordInspectedDiscovery(reconcileRecipeChange(split, hash), result.data.sessionsUsed);
      if (!project && wasDiscovery) setFreeHoldout(inspect);
      const runId = newProjectId();
      const persisted = toPersistedRun(result, {
        id: runId,
        createdAt: new Date().getTime(),
        accountName: runAcct?.name ?? null,
      });
      if (persisted) persistence.persistRun(persisted);
      setRunsById((prev) => ({ ...prev, [runId]: { recipe, series: loaded.series, result, accountName: runAcct?.name ?? null } }));
      setActiveRunId(runId);
      lab.update((current) => {
        const split = projectHoldout(current);
        const observed = split.frozenRecipeHash === holdout.frozenRecipeHash ? inspect(split) : recordInspectedDiscovery(split, result.data.sessionsUsed);
        const next = wasDiscovery ? attachProjectHoldout(current, observed) : current;
        return persisted ? attachProjectRun(next, persisted) : next;
      });
      if (project && !persisted) setNotice("This result could not be saved to the project.");
      setRunJob({ status: "idle" });
    } catch (error) {
      setRunJob({ status: "error", recipe, anchorDate, message: error instanceof Error ? error.message : "Could not complete this run." });
    } finally {
      running.current = false;
    }
  }

  function handleFindSimilar(series: BarSeries, mark: CardMark, markR: CardRSize, saveNow: boolean) {
    const markUtc = markTimeUtc(mark);
    const sim = findSimilarRecipe(series, { time: markUtc, price: mark.price, side: mark.side }, {
      rSizeUsd: project ? rSize.usd : markR.usd,
      playbookId,
    });
    if (!sim.ok) {
      setNotice(sim.reason);
      return;
    }
    setNotice(null);
    const anchor = sessionDate(markUtc);
    if (saveNow) {
      const saved = saveRecipe(recipeStore, sim.recipe);
      if (saved.ok) {
        setClientRecipeStore(saved.store);
        persistence.persistRecipes([saved.recipe]);
        rememberRecipe(saved.recipe.id, "recipes");
        setEditor({ mode: "edit", key: `${saved.recipe.id}@${saved.recipe.version}`, recipeId: saved.recipe.id, reasons: sim.reasons, anchorDate: anchor });
        if (!project) setTab("recipes");
        return;
      }
    }
    setEditor({
      mode: "edit",
      key: `sim-${markUtc}-${mark.side}`,
      recipeId: sim.recipe.id,
      initialDraft: draftFromRecipe(sim.recipe),
      reasons: sim.reasons,
      anchorDate: anchor,
    });
    rememberRecipe(null, "recipes");
    if (!project) setTab("recipes");
  }

  function openAtBar(barOpenMs: number, run: StoredRun) {
    const idx = run.series.byTime.get(barOpenMs);
    const close = idx !== undefined && Number.isFinite(run.series.close[idx]) ? run.series.close[idx] : 5900;
    const fields = markSeedFromBar(barOpenMs, close, run.recipe.side);
    setUserSeed({ key: `bar:${barOpenMs}`, ...fields, accountId: effectiveAccountId });
    setTab("mark");
  }

  const projectRuns = project ? persistence.runs.filter((run) => project.pinned_run_ids.includes(run.id)) : persistence.runs;
  const lastRuns = persistedLastRuns(projectRuns);
  for (const entry of Object.values(runsById)) lastRuns[entry.recipe.id] = runSummaryLine(entry.result);

  const selectedRunId = project ? project.resume.runId : activeRunId;
  const activeRun = selectedRunId ? runsById[selectedRunId] ?? null : null;
  const overlaySummary = activeRun
    ? overlayRecipe({
      recipe: activeRun.recipe,
      series: activeRun.series,
      trades: journal.trades,
      rSize: { usd: activeRun.result.data.rSize.usd, source: activeRun.result.data.rSize.source === "account" ? "account" : "default" },
      accountName: activeRun.accountName,
      run: activeRun.result,
      includeSamples,
      shield: prefs.shield,
    })
    : null;

  const editingStored = editor.mode === "edit" && editor.recipeId ? findRecipe(recipeStore, editor.recipeId) : undefined;
  const newestHasRuns = Boolean(editingStored && (
    Object.values(runsById).some(({ recipe }) => recipe.id === editingStored.id && recipe.version === editingStored.version)
    || runsCoverVersion(persistence.runs, editingStored.id, editingStored.version)
  ));
  const runnableRecipe: Recipe | undefined = editingStored
    ?? (editor.mode === "edit" && editor.initialDraft ? (editor.initialDraft as unknown as Recipe) : undefined);
  const library = project ? { recipes: recipeStore.recipes.filter((recipe) => project.recipe_ids.includes(recipe.id)) } : recipeStore;
  const recipes = latestRecipes(library);
  const selectedPlaybook = playbooks.find((item) => item.id === playbookId);
  return (
    <>
      <StrategyLabProjectBar lab={lab} dates={candidateDates()} recipes={latestRecipes(recipeStore)} busy={runJob.status === "loading"} basisLabel={basisLabel}
        defaults={{ playbook_id: playbookId, playbook_version: selectedPlaybook?.version_history?.at(-1)?.version,
          r_size_cents: Math.round(rSize.usd * 100), r_basis_account_id: rSize.source === "account" ? effectiveAccountId : null }} />
      <StrategyLabHeader
        tab={tab}
        onTabChange={setTab}
        archiveJob={archiveJob}
        onLoadArchive={() => { void handleLoadArchive(); }}
        notice={notice}
      />

      {tab === "mark" ? (
        <StrategyLabMark
          key={activeSeed?.key ?? "default"}
          seed={activeSeed}
          playbookId={playbookId}
          onPlaybookChange={(next) => setUserPlaybookId(next)}
          accountId={effectiveAccountId}
          onAccountChange={changeAccount}
          onFindSimilar={(series, mark, markR) => handleFindSimilar(series, mark, markR, false)}
          onSaveAsRecipe={(series, mark, markR) => handleFindSimilar(series, mark, markR, true)}
        />
      ) : null}

      {tab === "recipes" ? (
        editor.mode === "edit" && (runnableRecipe || !editor.recipeId) ? (
          <div className="sl-result">
            {editor.reasons && editor.reasons.length > 0 ? (
              <section className="sl-card" aria-label="Why these conditions">
                <h3 className="sl-card-title">Why these conditions</h3>
                <ul className="sl-overlay__conditions">
                  {editor.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
                </ul>
              </section>
            ) : null}
            {runnableRecipe ? (
              <>
                <StrategyLabHoldoutCard
                  sessions={candidateDates(editor.anchorDate)}
                  recipeHash={recipeFingerprint(runnableRecipe)}
                  split={holdout}
                  onChange={setHoldout}
                  disabled={runJob.status === "loading"}
                />
                <button type="button" className="sl-btn sl-btn--primary sl-btn--block" disabled={runJob.status === "loading"} onClick={() => { void executeRun(runnableRecipe, editor.anchorDate); }}>
                  Run over history ({projectDates.length && project ? projectDates.length : runSessionCount} sessions)
                </button>
              </>
            ) : null}
            <StrategyLabRecipeEditor
              key={editor.key} store={recipeStore} recipeId={editor.recipeId} playbookId={playbookId}
              initialDraft={editor.initialDraft} newestHasRuns={newestHasRuns} rSizeLabel={basisLabel}
              onSave={(nextStore, saved) => {
                setClientRecipeStore(nextStore);
                persistence.persistRecipes([saved]);
                rememberRecipe(saved.id, undefined, project ? recipeFingerprint(saved) : undefined);
                setEditor({ mode: "edit", key: `${saved.id}@${saved.version}`, recipeId: saved.id, anchorDate: editor.anchorDate });
              }}
              onCancel={() => { rememberRecipe(null); setEditor({ mode: "closed" }); }}
            />
          </div>
        ) : (
          <div><p className="sl-hint" hidden={editor.mode !== "edit"}>The saved recipe is unavailable on this device.</p><StrategyLabLibraryBar
            recipeStore={library}
            recipesCount={recipes.length}
            playbookId={playbookId}
            playbooks={playbooks}
            lastRuns={lastRuns}
            onPlaybookChange={setUserPlaybookId}
            onNew={() => { rememberRecipe(null); setEditor({ mode: "edit", key: `new-${Date.now()}`, recipeId: null }); }}
            onOpen={(id) => { rememberRecipe(id); setEditor({ mode: "edit", key: `open-${id}`, recipeId: id }); }}
            onLoadStarter={handleLoadStarter}
            onImportStore={(nextStore) => {
              setClientRecipeStore(project ? mergeRecipeStores(nextStore, recipeStore) : nextStore);
              persistence.persistRecipes(nextStore.recipes);
              lab.update((current) => attachProjectRecipes(current, nextStore.recipes.map((recipe) => recipe.id)));
            }}
            onNotice={setNotice}
          /></div>
        )
      ) : null}

      {tab === "runs" ? (
        <div className="sl-result">
          <details className="sl-group">
            <summary><span>Data limits</span></summary>
            <p className="sl-excluded" style={{ paddingBottom: 8 }}>{LIMITS_TEXT}</p>
          </details>
          {project ? null : (
            <details className="sl-group">
              <summary><span>Search count</span></summary>
              <p className="sl-hint">Every recipe you run counts toward one search. Start a new one before running an unrelated idea. Recipes that already ran stay in their search.</p>
              <button type="button" className="sl-btn sl-btn--block" disabled={runJob.status === "loading"} onClick={() => {
                setNotice(persistence.startSearch() ? "New search started. Earlier counts are kept." : "This device could not start a new search.");
              }}>
                Start a new search
              </button>
            </details>
          )}

          {runJob.status === "loading" ? <StrategyLabRunLoading done={runJob.done} total={runJob.total} /> : null}
          {runJob.status === "error" ? <StrategyLabRunError message={runJob.message} onRetry={() => { void executeRun(runJob.recipe, runJob.anchorDate); }} /> : null}
          {project ? <StrategyLabProjectRuns project={project} runs={projectRuns} recipes={recipes} fullResultId={activeRun ? selectedRunId : null}
            onSelect={(id) => lab.update((current) => ({ ...current, resume: { ...current.resume, runId: id } }))} /> : null}

          {activeRun ? (
            <StrategyLabResults
              result={activeRun.result}
              title={activeRun.recipe.name}
              accountName={activeRun.accountName}
              shield={prefs.shield}
              labelOf={(ref) => skillSliceLabel(ref)}
              series={activeRun.series}
              onOpenAt={(time) => openAtBar(time, activeRun)}
              slippageTicks={activeRun.recipe.slippageTicks}
              overlay={(
                <StrategyLabOverlay
                  summary={overlaySummary}
                  includeSamples={includeSamples}
                  onIncludeSamplesChange={setIncludeSamples}
                  hideBasis
                />
              )}
            />
          ) : runJob.status === "idle" && !project?.resume.runId ? (
            <section className="sl-card" aria-label="No run yet">
              <p className="sl-hint">
                No recipe run in this session yet. Mark a point and tap Find similar, or pick a saved recipe to run.
              </p>
              {recipes.length === 0 ? (
                <button type="button" className="sl-btn sl-btn--primary sl-btn--block" onClick={handleLoadStarter}>
                  Load Starter Recipe
                </button>
              ) : recipes.map((rcp) => (
                <button key={rcp.id} type="button" className="sl-btn sl-btn--block" onClick={() => { void executeRun(rcp); }}>
                  Run {rcp.name} (v{rcp.version})
                </button>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
