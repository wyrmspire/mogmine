// B5's local collection, synced to `mogmine_practice_sessions` by the shared sync layer (#190 pattern) when remote
// persistence is on: the device copy is written first, then copied in the background. Sessions archive, never delete.
import { useSyncExternalStore } from "react";
import type { TradingAccount } from "./accounts.ts";
import {
  canResumePracticeSession, practiceSessionMatchesAccount, resolvePracticeAccount, sanitizePracticeSession,
  sanitizePracticeSessions, type PracticeSession, type PracticeSessionScope,
} from "./practice-sessions.ts";
import { createCollectionSync } from "./persistence/store-sync.ts";
import type { CollectionSync, CollectionSyncOptions } from "./persistence/store-sync.ts";

export const PRACTICE_SESSIONS_STORAGE_KEY = "mogmine-practice-sessions-v1";

export interface PracticeSessionsState {
  hydrated: boolean;
  saved: boolean;
  sessions: readonly PracticeSession[];
}

export type NewPracticeSession = Pick<PracticeSession, "title" | "market_date" | "cursor_time">
  & Partial<Pick<PracticeSession, "playbook_id" | "playbook_version">>;

export type PracticeSessionPatch = Partial<Pick<PracticeSession,
  "title" | "cursor_time" | "playbook_id" | "playbook_version" | "plan_id" | "trade_ids" | "call_ids" | "review_id" | "lesson"
>>;

const serverState: PracticeSessionsState = { hydrated: false, saved: true, sessions: [] };
let state = serverState;
const listeners = new Set<() => void>();

function publish(next: PracticeSessionsState) {
  state = next;
  listeners.forEach((listener) => listener());
}

/** A remote pull replaced the list: keep the valid rows, write the device copy, publish. */
function applyRemote(next: PracticeSession[]) {
  const sessions = sanitizePracticeSessions(next);
  try {
    window.localStorage.setItem(PRACTICE_SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    publish({ hydrated: true, saved: true, sessions });
  } catch {
    publish({ hydrated: true, saved: false, sessions });
  }
}

function createSessionsSync(overrides: Partial<CollectionSyncOptions<PracticeSession>> = {}): CollectionSync {
  return createCollectionSync<PracticeSession>({
    key: "practice_sessions",
    getLocal: () => state.sessions,
    apply: applyRemote,
    ...overrides,
  });
}

let sessionsSync: CollectionSync = createSessionsSync();

/** Test hook: swap the syncer (e.g. an in-memory adapter). */
export function setPracticeSessionsSyncForTests(overrides: Partial<CollectionSyncOptions<PracticeSession>> = {}) {
  sessionsSync = createSessionsSync(overrides);
}

export function sanitizePracticeSessionsBackup(raw: unknown): PracticeSession[] | null {
  if (!Array.isArray(raw)) return null;
  const records = new Map<string, PracticeSession>();
  for (const value of raw) {
    const session = sanitizePracticeSession(value);
    if (!session || records.has(session.id)) return null;
    records.set(session.id, session);
  }
  return [...records.values()];
}

function readSessions(): PracticeSession[] {
  const raw = window.localStorage.getItem(PRACTICE_SESSIONS_STORAGE_KEY);
  const sessions = sanitizePracticeSessionsBackup(raw === null ? [] : JSON.parse(raw));
  if (!sessions) throw new Error("Invalid saved Practice sessions");
  return sessions;
}

function refresh() {
  try {
    publish({ hydrated: true, saved: true, sessions: readSessions() });
  } catch {
    publish({ ...state, hydrated: true, saved: false });
  }
}

export function hydratePracticeSessions(): void {
  if (state.hydrated || typeof window === "undefined") return;
  refresh();
  window.addEventListener("storage", (event) => {
    if (event.key === PRACTICE_SESSIONS_STORAGE_KEY || event.key === null) {
      refresh();
      sessionsSync.changed();
    }
  });
  sessionsSync.start();
}

export function getPracticeSessionsState(): PracticeSessionsState {
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePracticeSessionsStore(): PracticeSessionsState {
  return useSyncExternalStore(subscribe, getPracticeSessionsState, () => serverState);
}

type Write<T> = { sessions: PracticeSession[]; value: T };

async function write<T>(change: () => Write<T> | null): Promise<T | null> {
  if (typeof window === "undefined") return null;
  hydratePracticeSessions();
  const commit = () => {
    try {
      const next = change();
      if (!next) return null;
      window.localStorage.setItem(PRACTICE_SESSIONS_STORAGE_KEY, JSON.stringify(next.sessions));
      publish({ hydrated: true, saved: true, sessions: next.sessions });
      sessionsSync.changed();
      return next.value;
    } catch {
      publish({ ...state, saved: false });
      return null;
    }
  };
  // Serialize the collection read-modify-write across tabs on supported browsers.
  try {
    return window.navigator?.locks ? await window.navigator.locks.request(PRACTICE_SESSIONS_STORAGE_KEY, commit) : commit();
  } catch {
    publish({ ...state, saved: false });
    return null;
  }
}

export function createPracticeSession(
  scope: PracticeSessionScope, input: NewPracticeSession, now = new Date().toISOString(),
): Promise<PracticeSession | null> {
  return write(() => {
    const account = resolvePracticeAccount(scope);
    if (!account) return null;
    const sessions = readSessions();
    const session = sanitizePracticeSession({
      ...input, id: crypto.randomUUID(), user_id: account.user_id, account_id: account.id,
      status: "active", started_at: now, updated_at: now,
      plan_id: null, trade_ids: [], call_ids: [], review_id: null, lesson: "", completed_at: null,
    });
    return session && { sessions: [...sessions, session], value: session };
  });
}

function changeSession(
  scope: PracticeSessionScope, id: string, change: (session: PracticeSession) => unknown,
): Promise<PracticeSession | null> {
  return write(() => {
    const account = resolvePracticeAccount(scope);
    if (!account) return null;
    const sessions = readSessions();
    const current = sessions.find((session) => session.id === id);
    if (!current || !practiceSessionMatchesAccount(current, account)) return null;
    const next = sanitizePracticeSession(change(current));
    if (!next || next.updated_at < current.updated_at) return null;
    return { sessions: sessions.map((session) => session.id === id ? next : session), value: next };
  });
}

export function resumePracticeSession(scope: PracticeSessionScope, id: string, now = new Date().toISOString()): Promise<PracticeSession | null> {
  return changeSession(scope, id, (session) => canResumePracticeSession(session)
    ? { ...session, status: "active", updated_at: now } : null);
}

export function pausePracticeSession(
  scope: PracticeSessionScope, id: string, cursorTime: string, now = new Date().toISOString(),
): Promise<PracticeSession | null> {
  return changeSession(scope, id, (session) => session.status === "active"
    ? { ...session, status: "paused", cursor_time: cursorTime, updated_at: now } : null);
}

export function updatePracticeSession(
  scope: PracticeSessionScope, id: string, patch: PracticeSessionPatch, now = new Date().toISOString(),
): Promise<PracticeSession | null> {
  return changeSession(scope, id, (session) => {
    if (session.status === "archived" || ("cursor_time" in patch && session.status !== "active")) return null;
    const { title, cursor_time, playbook_id, playbook_version, plan_id, trade_ids, call_ids, review_id, lesson } = { ...session, ...patch };
    return { ...session, title, cursor_time, playbook_id, playbook_version, plan_id, trade_ids, call_ids, review_id, lesson, updated_at: now };
  });
}

/** HR-14 integrity: keep a pass's trade_ids true when one of its trades is removed (or restored by Undo). */
export function syncPassTradeLink(
  scope: PracticeSessionScope, trade: { id: string; practice_session_id?: string | null }, link: boolean,
): Promise<PracticeSession | null> {
  const passId = trade.practice_session_id;
  if (!passId) return Promise.resolve(null);
  const session = state.sessions.find((item) => item.id === passId);
  if (!session || session.trade_ids.includes(trade.id) === link) return Promise.resolve(null);
  const tradeIds = link ? [...session.trade_ids, trade.id] : session.trade_ids.filter((id) => id !== trade.id);
  return updatePracticeSession(scope, passId, { trade_ids: tradeIds });
}

export function completePracticeSession(
  scope: PracticeSessionScope, id: string, now = new Date().toISOString(),
): Promise<PracticeSession | null> {
  return changeSession(scope, id, (session) => canResumePracticeSession(session)
    ? { ...session, status: "completed", completed_at: now, updated_at: now } : null);
}

export function archivePracticeSession(
  scope: PracticeSessionScope, id: string, now = new Date().toISOString(),
): Promise<PracticeSession | null> {
  return changeSession(scope, id, (session) => ({ ...session, status: "archived", updated_at: now }));
}

export function getPracticeSessionsBackup(): PracticeSession[] | null {
  hydratePracticeSessions();
  return state.hydrated && state.saved ? sanitizePracticeSessionsBackup(state.sessions) : null;
}

export async function restorePracticeSessions(raw: unknown, accounts: readonly TradingAccount[]): Promise<boolean> {
  const sessions = sanitizePracticeSessionsBackup(raw);
  if (!sessions || !sessions.every((session) => accounts.some((account) => practiceSessionMatchesAccount(session, account)))) return false;
  return (await write(() => ({ sessions, value: true }))) ?? false;
}
