import type { WorkspaceResumeState } from "../workspace-state.ts";
import { normalizeSessions, type HoldoutSplit } from "./holdout.ts";

export const LAB_PROJECTS_STORAGE_KEY = "mogmine-strategy-lab-projects-v1";
export const labProjectsStorageKey = (ownerId: string) => `${LAB_PROJECTS_STORAGE_KEY}:${encodeURIComponent(ownerId)}`;

export const LAB_PROJECTS_TABLE = "mogmine_lab_projects";
const STATUSES = ["exploring", "frozen", "validated", "rejected", "archived"] as const;
const TABS = ["mark", "recipes", "runs"] as const;
type ProjectStatus = typeof STATUSES[number];
type ProjectTab = typeof TABS[number];

export interface ResearchProject {
  id: string;
  user_id: string;
  name: string;
  playbook_id: string | null;
  playbook_version: number | null;
  r_size_cents: number;
  r_basis_account_id: string | null;
  recipe_ids: string[];
  pinned_run_ids: string[];
  discovery_dates: string[];
  validation_dates: string[];
  hypothesis: string | null;
  conclusion: string | null;
  status: ProjectStatus;
  updated_at: string;
  holdout: Pick<HoldoutSplit, "mode" | "frozenRecipeHash" | "inspectedDiscoverySessions">;
  resume: { recipeId: string | null; runId: string | null; tab: ProjectTab };
}

export function projectObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

const key = (raw: unknown) =>
  typeof raw === "string" && raw.trim().length > 0 && raw.trim().length <= 200 ? raw.trim() : null;
const text = (raw: unknown) => typeof raw === "string" ? raw.trim() || null : null;
const positiveInteger = (raw: unknown): raw is number =>
  typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0;
const ids = (raw: unknown) => Array.isArray(raw)
  ? [...new Set(raw.map(key).filter((id): id is string => id !== null))]
  : [];

function dates(raw: unknown): string[] {
  return normalizeSessions(ids(raw).filter((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const value = new Date(date);
    return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === date;
  }));
}

export function sanitizeResearchProject(raw: unknown): ResearchProject | null {
  const row = projectObject(raw);
  const id = key(row.id);
  const owner = key(row.user_id);
  const name = key(row.name);
  const status = STATUSES.find((value) => value === row.status);
  const updated = typeof row.updated_at === "string" && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.updated_at)
    ? Date.parse(row.updated_at) : NaN;
  if (!id || id !== row.id || !owner || owner !== row.user_id || !name || !status ||
      !positiveInteger(row.r_size_cents) || !Number.isFinite(updated)) return null;

  const playbook = key(row.playbook_id);
  const recipeIds = ids(row.recipe_ids);
  const runIds = ids(row.pinned_run_ids);
  const holdout = projectObject(row.holdout);
  const resume = projectObject(row.resume);
  const recipeId = key(resume.recipeId);
  const runId = key(resume.runId);
  const frozenHash = key(holdout.frozenRecipeHash);
  return {
    id, user_id: owner, name, status, updated_at: new Date(updated).toISOString(),
    playbook_id: playbook,
    playbook_version: playbook && positiveInteger(row.playbook_version) ? row.playbook_version : null,
    r_size_cents: row.r_size_cents, r_basis_account_id: key(row.r_basis_account_id),
    recipe_ids: recipeIds, pinned_run_ids: runIds,
    discovery_dates: dates(row.discovery_dates), validation_dates: dates(row.validation_dates),
    hypothesis: text(row.hypothesis), conclusion: text(row.conclusion),
    holdout: {
      mode: frozenHash && holdout.mode === "validation" ? "validation" : "discovery",
      frozenRecipeHash: frozenHash,
      inspectedDiscoverySessions: dates(holdout.inspectedDiscoverySessions),
    },
    resume: {
      recipeId: recipeId && recipeIds.includes(recipeId) ? recipeId : null,
      runId: runId && runIds.includes(runId) ? runId : null,
      tab: TABS.find((tab) => tab === resume.tab) ?? "mark",
    },
  };
}

export type NewResearchProject = Pick<ResearchProject, "name" | "r_size_cents"> &
  Partial<Pick<ResearchProject, "playbook_id" | "playbook_version" | "r_basis_account_id" | "hypothesis">>;

export function createResearchProject(
  input: NewResearchProject, id: string, userId: string, now: string, split: HoldoutSplit,
): ResearchProject | null {
  return sanitizeResearchProject({
    ...input, id, user_id: userId, status: split.frozenRecipeHash ? "frozen" : "exploring",
    updated_at: now, discovery_dates: split.discoverySessions, validation_dates: split.validationSessions, holdout: split,
  });
}

export function researchProjectResume(project: ResearchProject | null): WorkspaceResumeState["lab"] {
  return project && project.status !== "archived"
    ? { projectId: project.id, ...project.resume }
    : { projectId: null, recipeId: null, runId: null, tab: null };
}

export function projectHoldout(project: ResearchProject): HoldoutSplit {
  return { ...project.holdout, discoverySessions: project.discovery_dates, validationSessions: project.validation_dates };
}

export function attachProjectHoldout(project: ResearchProject, split: HoldoutSplit): ResearchProject {
  const changed = project.holdout.frozenRecipeHash !== split.frozenRecipeHash
    || JSON.stringify(project.validation_dates) !== JSON.stringify(split.validationSessions)
    || JSON.stringify(project.discovery_dates) !== JSON.stringify(split.discoverySessions);
  const status = changed && project.status !== "archived" ? (split.frozenRecipeHash ? "frozen" : "exploring") : project.status;
  return {
    ...project, status, discovery_dates: split.discoverySessions, validation_dates: split.validationSessions,
    holdout: {
      mode: split.mode, frozenRecipeHash: split.frozenRecipeHash,
      inspectedDiscoverySessions: normalizeSessions([...project.holdout.inspectedDiscoverySessions, ...split.inspectedDiscoverySessions]),
    },
  };
}

export function attachProjectRecipes(project: ResearchProject, recipeIds: readonly string[]): ResearchProject {
  return { ...project, recipe_ids: ids([...project.recipe_ids, ...recipeIds]) };
}

export function attachProjectRun(project: ResearchProject, run: { id: string; recipeId: string }): ResearchProject {
  return {
    ...attachProjectRecipes(project, [run.recipeId]),
    pinned_run_ids: ids([run.id, ...project.pinned_run_ids]),
    resume: { ...project.resume, recipeId: run.recipeId, runId: run.id },
  };
}

export interface LabProjectRow {
  user_id: string;
  id: string;
  record: ResearchProject;
}

/** Callers supply the authenticated row owner and the local owner they are allowed to map. */
export function toLabProjectRow(project: ResearchProject, userId: string, localOwnerId = userId): LabProjectRow | null {
  const record = sanitizeResearchProject(project);
  if (!record || record.user_id !== localOwnerId ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)) return null;
  return { user_id: userId, id: record.id, record: { ...record, user_id: userId } };
}

export function fromLabProjectRow(raw: unknown, userId: string): ResearchProject | null {
  const row = projectObject(raw);
  const record = sanitizeResearchProject(row.record);
  return record && row.user_id === userId && record.user_id === userId && row.id === record.id ? record : null;
}
