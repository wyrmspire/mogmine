import { useMemo, useSyncExternalStore } from "react";
import { projectObject, sanitizeResearchProject, type ResearchProject } from "./projects.ts";

export const LAB_PROJECTS_STORAGE_KEY = "mogmine-strategy-lab-projects-v1";
export const labProjectsStorageKey = (ownerId: string) => `${LAB_PROJECTS_STORAGE_KEY}:${encodeURIComponent(ownerId)}`;

export interface ResearchProjectsState {
  selectedProjectId: string | null;
  projects: ResearchProject[];
}

type StoreResult<T> = { ok: true; value: T } | { ok: false; error: string };
type ProjectStorage = Pick<Storage, "getItem" | "setItem">;
export type ResearchProjectAction =
  | { type: "create"; project: ResearchProject }
  | { type: "select"; id: string | null }
  | { type: "archive"; id: string; clearSelection?: boolean }
  | { type: "update"; id: string; update: (project: ResearchProject) => ResearchProject };

const EMPTY: ResearchProjectsState = { selectedProjectId: null, projects: [] };
const invalid = { ok: false, error: "Saved research projects could not be read." } as const;
const unavailable = { ok: false, error: "Research project storage is unavailable on this device." } as const;
const missing = { ok: false, error: "This research project is unavailable or archived." } as const;

export function resolveResearchProject(state: ResearchProjectsState, id = state.selectedProjectId): ResearchProject | null {
  return state.projects.find((project) => project.id === id && project.status !== "archived") ?? null;
}

export function parseResearchProjects(raw: string | null, ownerId: string): StoreResult<ResearchProjectsState> {
  if (raw === null) return { ok: true, value: EMPTY };
  try {
    const { projects, selectedProjectId } = projectObject(JSON.parse(raw));
    if (!Array.isArray(projects) || (selectedProjectId !== null && typeof selectedProjectId !== "string")) return invalid;
    const byId = new Map<string, ResearchProject>();
    for (const entry of projects) {
      const project = sanitizeResearchProject(entry);
      if (!project || project.user_id !== ownerId || byId.has(project.id)) return invalid;
      byId.set(project.id, project);
    }
    return { ok: true, value: { selectedProjectId, projects: [...byId.values()] } };
  } catch {
    return invalid;
  }
}

export function applyResearchProjectAction(
  state: ResearchProjectsState, action: ResearchProjectAction, ownerId: string, now: string,
): StoreResult<ResearchProjectsState> {
  if (action.type === "select") {
    if (action.id !== null && !resolveResearchProject(state, action.id)) return missing;
    return { ok: true, value: { ...state, selectedProjectId: action.id } };
  }
  if (action.type === "create") {
    const project = sanitizeResearchProject(action.project);
    if (!project || project.user_id !== ownerId || project.status === "archived" || state.projects.some((item) => item.id === project.id)) {
      return { ok: false, error: "Could not create the research project." };
    }
    return { ok: true, value: { selectedProjectId: project.id, projects: [project, ...state.projects] } };
  }
  const project = resolveResearchProject(state, action.id);
  if (!project || project.user_id !== ownerId) return missing;
  const updated = action.type === "archive" ? { ...project, status: "archived" } : action.update(project);
  const next = sanitizeResearchProject({ ...updated, id: project.id, user_id: ownerId, updated_at: now });
  if (!next) return { ok: false, error: "Could not update the research project." };
  const clearSelection = next.status === "archived" && (state.selectedProjectId === next.id ||
    (action.type === "archive" && action.clearSelection));
  return { ok: true, value: {
    selectedProjectId: clearSelection ? null : state.selectedProjectId,
    projects: state.projects.map((item) => item.id === next.id ? next : item),
  } };
}

export function saveResearchProjectAction(
  storage: ProjectStorage, ownerId: string, action: ResearchProjectAction, now: string,
): StoreResult<ResearchProjectsState> {
  const key = labProjectsStorageKey(ownerId);
  let raw: string | null;
  try { raw = storage.getItem(key); } catch { return unavailable; }
  const state = parseResearchProjects(raw, ownerId);
  if (!state.ok) return state;
  const result = applyResearchProjectAction(state.value, action, ownerId, now);
  if (!result.ok) return result;
  try {
    storage.setItem(key, JSON.stringify(result.value));
    return result;
  } catch {
    return { ok: false, error: "Research project changes could not be saved on this device." };
  }
}

const CHANGED = "mogmine-lab-projects-changed";
const UNAVAILABLE = Symbol("project storage unavailable");
const serverSnapshot = () => undefined;

function subscribe(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useResearchProjects(ownerId: string) {
  const raw = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(labProjectsStorageKey(ownerId)); } catch { return UNAVAILABLE; }
  }, serverSnapshot);
  return useMemo(() => raw === undefined
    ? null
    : raw === UNAVAILABLE ? unavailable : parseResearchProjects(raw, ownerId), [ownerId, raw]);
}

export async function dispatchResearchProjectAction(
  ownerId: string, action: ResearchProjectAction,
): Promise<StoreResult<ResearchProjectsState>> {
  const save = () => {
    const result = saveResearchProjectAction(window.localStorage, ownerId, action, new Date().toISOString());
    if (result.ok) window.dispatchEvent(new Event(CHANGED));
    return result;
  };
  try {
    return await (navigator.locks ? navigator.locks.request(labProjectsStorageKey(ownerId), save) : save());
  } catch {
    return unavailable;
  }
}
