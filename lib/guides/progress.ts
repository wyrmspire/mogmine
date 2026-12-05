import { useSyncExternalStore } from "react";

export const GUIDE_PROGRESS_KEY = "mogmine-guides-v1";

export interface GuideProgress { completed: Record<string, string> }

const EMPTY: GuideProgress = { completed: {} };
let progress: GuideProgress = EMPTY;
let hydrated = false;
const listeners = new Set<() => void>();

export function parseGuideProgress(raw: unknown): GuideProgress {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { completed: {} };
  const candidate = (raw as { completed?: unknown }).completed;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return { completed: {} };
  const completed: Record<string, string> = {};
  for (const [route, value] of Object.entries(candidate)) {
    if (route.startsWith("/") && typeof value === "string" && value.trim()) completed[route] = value;
  }
  return { completed };
}

export function isGuideRouteCompleted(value: GuideProgress, route: string): boolean {
  return typeof value.completed[route] === "string" && value.completed[route].length > 0;
}

export function withGuideRouteCompleted(value: GuideProgress, route: string, atIso: string): GuideProgress {
  return { completed: { ...value.completed, [route]: atIso } };
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try { progress = parseGuideProgress(JSON.parse(localStorage.getItem(GUIDE_PROGRESS_KEY) ?? "null")); } catch { progress = { completed: {} }; }
}

function subscribe(listener: () => void) {
  hydrate();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write() {
  try { localStorage.setItem(GUIDE_PROGRESS_KEY, JSON.stringify(progress)); } catch { /* best effort */ }
}

export function useGuideProgress(): GuideProgress {
  return useSyncExternalStore(subscribe, () => { hydrate(); return progress; }, () => EMPTY);
}

export function markGuideRouteCompleted(route: string) {
  hydrate();
  progress = withGuideRouteCompleted(progress, route, new Date().toISOString());
  write();
  listeners.forEach((listener) => listener());
}

export function resetGuideProgressForTests() {
  progress = EMPTY;
  hydrated = false;
  listeners.clear();
  if (typeof window !== "undefined") { try { localStorage.removeItem(GUIDE_PROGRESS_KEY); } catch { /* best effort */ } }
}
