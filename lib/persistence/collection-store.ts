// W12: one device store per learning-loop collection (journal_entries, goals, memories), built on the same pattern as
// the Practice sessions store: the device copy is written first, then `createCollectionSync` copies it to
// `mogmine_<table>` in the background when remote persistence is on. Rows archive, never delete.
import { useSyncExternalStore } from "react";
import { createCollectionSync } from "./store-sync.ts";
import type { CollectionSync, CollectionSyncOptions } from "./store-sync.ts";
import type { CollectionKey } from "./contract.ts";

export interface CollectionStoreState<T> {
  hydrated: boolean;
  /** False when the device copy could not be read or written (blocked or full storage). */
  saved: boolean;
  items: readonly T[];
}

export interface CollectionStore<T extends { id: string }> {
  readonly storageKey: string;
  hydrate(): void;
  getState(): CollectionStoreState<T>;
  useStore(): CollectionStoreState<T>;
  /** Insert or replace by id. Null when the record fails its sanitizer or is older than the stored copy. */
  upsert(record: T): Promise<T | null>;
  /** Marks the record archived (never deletes). Null when unknown or it cannot be archived. */
  archive(id: string, now?: string): Promise<T | null>;
  getBackup(): T[] | null;
  /** All-or-nothing: null when any row is invalid or ids repeat. */
  parseBackup(raw: unknown): T[] | null;
  restore(raw: unknown): Promise<boolean>;
  setSyncForTests(overrides?: Partial<CollectionSyncOptions<T>>): void;
}

export interface CollectionStoreConfig<T extends { id: string }> {
  key: CollectionKey;
  storageKey: string;
  sanitize(raw: unknown): T | null;
}

export function createLocalCollectionStore<T extends { id: string; updated_at: string }>(config: CollectionStoreConfig<T>): CollectionStore<T> {
  const { key, storageKey, sanitize } = config;
  const serverState: CollectionStoreState<T> = { hydrated: false, saved: true, items: [] };
  let state = serverState;
  const listeners = new Set<() => void>();
  const publish = (next: CollectionStoreState<T>) => { state = next; listeners.forEach((listener) => listener()); };

  function parseBackup(raw: unknown): T[] | null {
    if (!Array.isArray(raw)) return null;
    const records = new Map<string, T>();
    for (const value of raw) {
      const record = sanitize(value);
      if (!record || records.has(record.id)) return null;
      records.set(record.id, record);
    }
    return [...records.values()];
  }

  function read(): T[] {
    const raw = window.localStorage.getItem(storageKey);
    const items = parseBackup(raw === null ? [] : JSON.parse(raw));
    if (!items) throw new Error(`Invalid saved ${key}`);
    return items;
  }

  function applyRemote(next: T[]) {
    const items = next.flatMap((value) => { const record = sanitize(value); return record ? [record] : []; });
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(items));
      publish({ hydrated: true, saved: true, items });
    } catch {
      publish({ hydrated: true, saved: false, items });
    }
  }

  const makeSync = (overrides: Partial<CollectionSyncOptions<T>> = {}): CollectionSync =>
    createCollectionSync<T>({ key, getLocal: () => state.items, apply: applyRemote, ...overrides });
  let sync = makeSync();

  function refresh() {
    try { publish({ hydrated: true, saved: true, items: read() }); } catch { publish({ ...state, hydrated: true, saved: false }); }
  }

  function hydrate() {
    if (state.hydrated || typeof window === "undefined") return;
    refresh();
    window.addEventListener("storage", (event) => {
      if (event.key === storageKey || event.key === null) { refresh(); sync.changed(); }
    });
    sync.start();
  }

  async function write<R>(change: () => { items: T[]; value: R } | null): Promise<R | null> {
    if (typeof window === "undefined") return null;
    hydrate();
    const commit = () => {
      try {
        const next = change();
        if (!next) return null;
        window.localStorage.setItem(storageKey, JSON.stringify(next.items));
        publish({ hydrated: true, saved: true, items: next.items });
        sync.changed();
        return next.value;
      } catch {
        publish({ ...state, saved: false });
        return null;
      }
    };
    try {
      return window.navigator?.locks ? await window.navigator.locks.request(storageKey, commit) : commit();
    } catch {
      publish({ ...state, saved: false });
      return null;
    }
  }

  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

  return {
    storageKey,
    hydrate,
    getState: () => state,
    useStore: () => useSyncExternalStore(subscribe, () => state, () => serverState),
    upsert: (record) => write(() => {
      const next = sanitize(record);
      if (!next) return null;
      const items = read();
      const current = items.find((item) => item.id === next.id);
      if (current && next.updated_at < current.updated_at) return null;
      return { items: current ? items.map((item) => (item.id === next.id ? next : item)) : [...items, next], value: next };
    }),
    archive: (id, now = new Date().toISOString()) => write(() => {
      const items = read();
      const current = items.find((item) => item.id === id);
      const next = current && sanitize({ ...current, archived: true, updated_at: now > current.updated_at ? now : current.updated_at });
      return next ? { items: items.map((item) => (item.id === id ? next : item)), value: next } : null;
    }),
    getBackup: () => { hydrate(); return state.hydrated && state.saved ? parseBackup(state.items) : null; },
    parseBackup,
    restore: async (raw) => {
      const items = parseBackup(raw);
      return items ? (await write(() => ({ items, value: true }))) ?? false : false;
    },
    setSyncForTests: (overrides = {}) => { sync = makeSync(overrides); },
  };
}
