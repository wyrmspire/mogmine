// Browser storage persistence probe and iOS Safari 7-day script-storage eviction warning (RM-A12).
import { useSyncExternalStore } from "react";

export const STORAGE_WARN_DISMISSED_KEY = "mogmine-storage-warn-dismissed-v1";

export type StoragePersistStatus = "unknown" | "persisted" | "best-effort" | "unsupported";

export interface StoragePersistState {
  status: StoragePersistStatus;
  standalonePwa: boolean;
  dismissed: boolean;
  checkedAt: string | null;
}

const INITIAL_STATE: StoragePersistState = {
  status: "unknown",
  standalonePwa: false,
  dismissed: false,
  checkedAt: null,
};

let state: StoragePersistState = INITIAL_STATE;
let inFlight: Promise<StoragePersistState> | null = null;
const listeners = new Set<() => void>();

function setState(next: StoragePersistState): StoragePersistState {
  state = next;
  listeners.forEach((listener) => listener());
  return state;
}

export function shouldWarnLocalEviction(opts: {
  status: StoragePersistStatus;
  syncEnabled: boolean;
  standalonePwa: boolean;
  dismissed: boolean;
}): boolean {
  return (
    !opts.syncEnabled &&
    !opts.standalonePwa &&
    !opts.dismissed &&
    (opts.status === "best-effort" || opts.status === "unsupported")
  );
}

export function isStandalonePwa(win?: Partial<Window>): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : undefined);
  if (!target) return false;

  let displayStandalone = false;
  try {
    displayStandalone = target.matchMedia?.("(display-mode: standalone)")?.matches === true;
  } catch {
    displayStandalone = false;
  }

  const nav = (
    win !== undefined
      ? win.navigator
      : target.navigator ?? (typeof navigator !== "undefined" ? navigator : undefined)
  ) as (Navigator & { standalone?: boolean }) | undefined;

  return displayStandalone || nav?.standalone === true;
}

function readDismissed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    const raw = localStorage.getItem(STORAGE_WARN_DISMISSED_KEY);
    return raw === "1" || raw === "true";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_WARN_DISMISSED_KEY, "1");
  } catch {
    // Storage can be blocked in private contexts; keep the dismissal in memory for this session.
  }
}

async function probeStorageStatus(): Promise<StoragePersistStatus> {
  if (typeof navigator === "undefined") return "unsupported";
  const storage = navigator.storage;
  if (!storage || typeof storage.persisted !== "function") return "unsupported";

  try {
    const alreadyPersisted = Boolean(await storage.persisted());
    if (alreadyPersisted) return "persisted";
    if (typeof storage.persist !== "function") return "best-effort";
    const granted = Boolean(await storage.persist());
    return granted ? "persisted" : "best-effort";
  } catch {
    return "unsupported";
  }
}

export async function hydrateStoragePersist(): Promise<StoragePersistState> {
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const standalonePwa = isStandalonePwa();
    const initialDismissed = state.dismissed || readDismissed();
    const status = await probeStorageStatus();
    const next: StoragePersistState = {
      status,
      standalonePwa,
      dismissed: initialDismissed || state.dismissed || readDismissed(),
      checkedAt: new Date().toISOString(),
    };
    return setState(next);
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

export function dismissStorageEvictionWarning(): void {
  writeDismissed();
  if (state.dismissed) return;
  setState({ ...state, dismissed: true });
}

export function getStoragePersistState(): StoragePersistState {
  return state;
}

/** Test hook: reset in-memory persistence state between unit tests. */
export function resetStoragePersistForTests(): void {
  inFlight = null;
  state = INITIAL_STATE;
  listeners.clear();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useStoragePersistState(): StoragePersistState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL_STATE);
}
