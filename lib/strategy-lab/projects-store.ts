import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createCollectionSync, type CollectionSync } from "../persistence/store-sync.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";
import { labProjectsStorageKey, projectObject, sanitizeResearchProject, type ResearchProject } from "./projects.ts";

export { LAB_PROJECTS_STORAGE_KEY, labProjectsStorageKey } from "./projects.ts";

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

// Remote sync (#190 pattern, W10 integration) for the device owner: the device blob is written first, then the list
// is copied to `mogmine_lab_projects` in the background. Pulled rows are stamped with the device owner, because the
// parser refuses a blob whose projects name another owner.
let labSync: CollectionSync | null = null;

function syncFor(ownerId: string): CollectionSync | null {
  if (ownerId !== DEFAULT_OWNER_USER_ID || typeof window === "undefined") return null;
  labSync ??= createCollectionSync<ResearchProject>({
    key: "lab_projects",
    getLocal: () => {
      const state = parseResearchProjects(window.localStorage.getItem(labProjectsStorageKey(ownerId)), ownerId);
      return state.ok ? state.value.projects : [];
    },
    apply: (next) => {
      const key = labProjectsStorageKey(ownerId);
      const current = parseResearchProjects(window.localStorage.getItem(key), ownerId);
      const projects = next.flatMap((raw) => {
        const project = sanitizeResearchProject({ ...raw, user_id: ownerId });
        return project ? [project] : [];
      });
      const selected = current.ok && projects.some((project) => project.id === current.value.selectedProjectId)
        ? current.value.selectedProjectId : null;
      try {
        window.localStorage.setItem(key, JSON.stringify({ selectedProjectId: selected, projects }));
        window.dispatchEvent(new Event(CHANGED));
      } catch { /* device storage full or blocked: the remote copy stays for the next pull */ }
    },
  });
  return labSync;
}

export function useResearchProjects(ownerId: string) {
  useEffect(() => { syncFor(ownerId)?.start(); }, [ownerId]);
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
    if (result.ok) {
      window.dispatchEvent(new Event(CHANGED));
      if (action.type !== "select") syncFor(ownerId)?.changed();
    }
    return result;
  };
  try {
    return await (navigator.locks ? navigator.locks.request(labProjectsStorageKey(ownerId), save) : save());
  } catch {
    return unavailable;
  }
}

/** Backup (W10): the device owner's research projects. */
export function getLabProjectsBackup(ownerId = DEFAULT_OWNER_USER_ID): ResearchProject[] {
  if (typeof window === "undefined") return [];
  try {
    const state = parseResearchProjects(window.localStorage.getItem(labProjectsStorageKey(ownerId)), ownerId);
    return state.ok ? state.value.projects : [];
  } catch {
    return [];
  }
}

/** Restore: merge by id, the backup's copy wins; projects only on this device stay. Rows are stamped with the owner. */
export function restoreLabProjects(raw: readonly unknown[], ownerId = DEFAULT_OWNER_USER_ID): boolean {
  if (typeof window === "undefined") return false;
  const key = labProjectsStorageKey(ownerId);
  try {
    const current = parseResearchProjects(window.localStorage.getItem(key), ownerId);
    const kept = current.ok ? current.value : { selectedProjectId: null, projects: [] };
    const incoming = raw.flatMap((item) => {
      const project = sanitizeResearchProject({ ...(item as object), user_id: ownerId });
      return project ? [project] : [];
    });
    const ids = new Set(incoming.map((project) => project.id));
    const projects = [...kept.projects.filter((project) => !ids.has(project.id)), ...incoming];
    window.localStorage.setItem(key, JSON.stringify({ selectedProjectId: kept.selectedProjectId, projects }));
    window.dispatchEvent(new Event(CHANGED));
    syncFor(ownerId)?.changed();
    return true;
  } catch {
    return false;
  }
}
