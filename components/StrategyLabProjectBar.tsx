import { useEffect, useRef, useState, type FormEvent } from "react";
import type { WorkspaceResumeState } from "@/lib/workspace-state";
import {
  attachProjectRecipes, createResearchProject, researchProjectResume, type NewResearchProject, type ResearchProject,
} from "@/lib/strategy-lab/projects";
import {
  dispatchResearchProjectAction, resolveResearchProject, useResearchProjects, type ResearchProjectAction,
} from "@/lib/strategy-lab/projects-store";
import { computeDefaultHoldoutSplit } from "@/lib/strategy-lab/holdout";
import type { PersistedRun } from "@/lib/strategy-lab/persistence";
import { runSummaryLine } from "@/lib/strategy-lab/results-view";
import type { Recipe } from "@/lib/strategy-lab/types";

export interface StrategyLabWorkspaceProps {
  ownerId?: string;
  initialResume?: WorkspaceResumeState["lab"];
  onResumeChangeAction?: (resume: WorkspaceResumeState["lab"]) => void;
}

export function useLabProject(ownerId: string, { initialResume, onResumeChangeAction }: StrategyLabWorkspaceProps, deepLink: boolean) {
  const state = useResearchProjects(ownerId);
  const [initialProjectId, setInitialProjectId] = useState<string | null | undefined>(
    () => deepLink ? null : initialResume?.projectId ?? undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const projects = state?.ok ? state.value.projects : [];
  const id = initialProjectId === undefined && state?.ok ? state.value.selectedProjectId : initialProjectId ?? null;
  const project = state?.ok ? resolveResearchProject(state.value, id) : null;
  const { projectId, recipeId, runId, tab } = researchProjectResume(project);
  const resumeHandler = useRef(onResumeChangeAction);
  useEffect(() => { resumeHandler.current = onResumeChangeAction; }, [onResumeChangeAction]);
  const canReportResume = Boolean(state?.ok && (!deepLink || initialProjectId !== null) && (!id || project));
  useEffect(() => {
    if (canReportResume) resumeHandler.current?.({ projectId, recipeId, runId, tab });
  }, [canReportResume, projectId, recipeId, runId, tab]);

  async function dispatch(action: ResearchProjectAction): Promise<boolean> {
    const result = await dispatchResearchProjectAction(ownerId, action);
    setError(result.ok ? null : result.error);
    if (result.ok && (action.type === "select" || action.type === "create" || action.type === "archive")) {
      setInitialProjectId(undefined);
    }
    return result.ok;
  }

  return {
    project, projects, id, loading: state === null, canWrite: state?.ok === true, dispatch,
    error: error ?? (state && !state.ok ? state.error : state?.ok && id && !project ? "The saved project is unavailable or archived." : null),
    update(update: (current: ResearchProject) => ResearchProject) {
      if (project) void dispatch({ type: "update", id: project.id, update });
    },
    async create(input: NewResearchProject, dates: readonly string[]) {
      const created = createResearchProject(input, newProjectId(), ownerId, new Date().toISOString(), computeDefaultHoldoutSplit(dates));
      if (!created) { setError("Enter a valid project name and risk size."); return false; }
      return dispatch({ type: "create", project: created });
    },
  };
}

export function newProjectId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID()
    : [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

type LabProject = ReturnType<typeof useLabProject>;

export function StrategyLabProjectBar({ lab, defaults, dates, recipes, busy, basisLabel }: {
  lab: LabProject;
  defaults: Omit<NewResearchProject, "name">;
  dates: readonly string[];
  recipes: readonly Recipe[];
  busy: boolean;
  basisLabel: string;
}) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const { project, id, projects } = lab;
  const active = projects.filter((item) => item.status !== "archived");
  const archived = projects.filter((item) => item.status === "archived");
  const attachable = project ? recipes.filter((recipe) => !project.recipe_ids.includes(recipe.id)) : [];
  const disabled = busy || saving || !lab.canWrite;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      if (await lab.create({ ...defaults, name }, dates)) setName("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="sl-card sl-form" aria-label="Strategy Lab projects" style={{ marginBottom: 12 }}>
      <div className="sl-card-head">
        <h2 className="sl-card-title">Research projects</h2>
        <strong className="sl-archive__pill" data-tone="loaded">1R sizing basis (Hypothetical)</strong>
      </div>
      <p className="sl-hint">Lab results are hypothetical and excluded from journal trades and account totals. The account selected below acts solely as the 1R sizing basis.</p>
      {lab.loading ? <p role="status">Loading research projects…</p> : null}
      {lab.error ? <p className="sl-notice" role="alert">{lab.error}</p> : null}
      {lab.canWrite && active.length === 0 ? <p className="sl-hint">No active projects. Create one to save your research context.</p> : null}
      <label className="sl-field">
        <span className="sl-label">Active project (Hypothetical 1R sizing basis)</span>
        <select className="sl-input" value={id ?? ""} disabled={disabled}
          onChange={(event) => { void lab.dispatch({ type: "select", id: event.target.value || null }); }}>
          <option value="">Work without a project</option>
          {id && !project ? <option value={id} disabled>Unavailable project</option> : null}
          {active.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <details className="sl-group">
        <summary>New project</summary>
        <form className="sl-form" onSubmit={(event) => { void create(event); }}>
          <label className="sl-field">
            <span className="sl-label">Project name</span>
            <input className="sl-input" value={name} maxLength={200} required disabled={disabled}
              onChange={(event) => setName(event.target.value)} />
          </label>
          <button className="sl-btn" type="submit" disabled={disabled || !name.trim()}>Create project</button>
        </form>
      </details>
      {project && attachable.length > 0 ? (
        <label className="sl-field">
          <span className="sl-label">Attach an existing recipe</span>
          <select className="sl-input" value="" disabled={disabled} onChange={(event) => {
            const recipeId = event.target.value;
            if (recipeId) lab.update((current) => attachProjectRecipes(current, [recipeId]));
          }}>
            <option value="">Choose a recipe</option>
            {attachable.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name}</option>)}
          </select>
        </label>
      ) : null}
      {project ? (
        <>
          <p className="sl-basis">{basisLabel}</p>
          <button className="sl-btn" type="button" disabled={disabled}
            onClick={() => { void lab.dispatch({ type: "archive", id: project.id, clearSelection: true }); }}>Archive project</button>
        </>
      ) : null}
      {archived.length > 0 ? (
        <details className="sl-group">
          <summary>Archived projects ({archived.length})</summary>
          <ul>{archived.map((item) => <li key={item.id} style={{ overflowWrap: "anywhere" }}>{item.name}</li>)}</ul>
        </details>
      ) : null}
    </section>
  );
}

export function StrategyLabProjectRuns({ project, runs, recipes, fullResultId, onSelect }: {
  project: ResearchProject;
  runs: readonly PersistedRun[];
  recipes: readonly Recipe[];
  fullResultId: string | null;
  onSelect: (id: string) => void;
}) {
  if (!project.pinned_run_ids.length) return null;
  const selectedId = project.resume.runId;
  const selected = runs.find((run) => run.id === selectedId);
  return (
    <section className="sl-card sl-form" aria-label="Project runs">
      <label className="sl-field">
        <span className="sl-label">Saved hypothetical runs</span>
        <select className="sl-input" value={selectedId ?? ""} onChange={(event) => onSelect(event.target.value)}>
          <option value="" disabled>Choose a run</option>
          {project.pinned_run_ids.map((id, index) => {
            const run = runs.find((item) => item.id === id);
            const name = recipes.find((recipe) => recipe.id === run?.recipeId)?.name;
            return <option key={id} value={id}>{run ? `${name ?? run.recipeId} · v${run.recipeVersion} · ${run.createdAt.slice(0, 16)} UTC` : `Run ${index + 1} · unavailable`}</option>;
          })}
        </select>
      </label>
      {selectedId && selectedId !== fullResultId ? (
        selected ? (
          <p className="sl-hint">
            Saved summary. {Array.isArray(selected.summary.data.sessionsUsed) ? runSummaryLine(selected.summary) : ""}
            {" "}Run the recipe again to view chart details.
          </p>
        ) : <p className="sl-hint" role="status">This run’s saved results are unavailable on this device.</p>
      ) : null}
    </section>
  );
}
