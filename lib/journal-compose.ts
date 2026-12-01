// W12 journal: pure logic for writing an entry: where it is scoped by default and how a draft becomes a JournalEntry.
// Same scope rules as plans (newPlanScope): the workspace's write account, and the resumed pass in Practice.
import type { TradingAccount } from "./accounts.ts";
import {
  JOURNAL_ENTRY_KINDS, parseJournalEntry, type CheckIn, type CheckInScale, type JournalEntry, type JournalEntryKind, type JournalEntryWorkspace,
} from "./journal-entries.ts";
import { newPlanScope } from "./practice-recording.ts";
import type { PracticeSession } from "./practice-sessions.ts";
import type { Prefs } from "./prefs-sanitize.ts";
import type { RecordRef } from "./record-ref.ts";

export const JOURNAL_KIND_LABELS: Record<JournalEntryKind, string> = {
  reflection: "Reflection", observation: "Observation", lesson: "Lesson", check_in: "Check-in", preparation: "Preparation", note: "Note",
};
export const JOURNAL_KIND_ORDER: readonly JournalEntryKind[] = JOURNAL_ENTRY_KINDS;

export interface EntryScope {
  workspace: JournalEntryWorkspace;
  account_id: string | null;
  practice_session_id: string | null;
  /** Market time of the resumed pass, so a Practice entry says which replay moment it is about. */
  market_at: string | null;
}

export function newEntryScope(
  workspace: JournalEntryWorkspace,
  prefs: Pick<Prefs, "writeAccountByWorkspace" | "workspaceResume">,
  accounts: readonly TradingAccount[],
  sessions: readonly PracticeSession[],
): EntryScope {
  const { account_id, practice_session_id, pass } = newPlanScope(workspace, prefs, accounts, sessions);
  return { workspace, account_id: account_id ?? null, practice_session_id: practice_session_id ?? null, market_at: pass?.cursor_time || null };
}

export interface EntryDraft {
  kind: JournalEntryKind;
  title: string;
  body: string;
  mood: string; energy: string; focus: string; sleepHours: string;
  refs: readonly RecordRef[];
}
export const EMPTY_DRAFT: EntryDraft = { kind: "reflection", title: "", body: "", mood: "", energy: "", focus: "", sleepHours: "", refs: [] };

const scale = (value: string): CheckInScale | undefined => {
  const n = Number(value);
  return value.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 5 ? (n as CheckInScale) : undefined;
};

export function draftCheckIn(draft: EntryDraft): CheckIn | undefined {
  if (draft.kind !== "check_in") return undefined;
  const sleep = draft.sleepHours.trim() === "" ? undefined : Number(draft.sleepHours);
  const out: CheckIn = {
    ...(scale(draft.mood) && { mood: scale(draft.mood) }), ...(scale(draft.energy) && { energy: scale(draft.energy) }),
    ...(scale(draft.focus) && { focus: scale(draft.focus) }), ...(sleep !== undefined && Number.isFinite(sleep) && { sleep_hours: sleep }),
  };
  return Object.keys(out).length ? out : undefined;
}

export function draftFromEntry(entry: JournalEntry): EntryDraft {
  const c = entry.check_in;
  return { kind: entry.kind, title: entry.title ?? "", body: entry.body, refs: entry.refs,
    mood: c?.mood?.toString() ?? "", energy: c?.energy?.toString() ?? "", focus: c?.focus?.toString() ?? "", sleepHours: c?.sleep_hours?.toString() ?? "" };
}

/** A new entry (no `existing`) or an edit that keeps the original's id, scope, times, attachments and origin. Says why it refuses. */
export function buildJournalEntry(
  draft: EntryDraft, ctx: { userId: string; id: string; now: string; scope: EntryScope; existing?: JournalEntry },
): { ok: true; entry: JournalEntry } | { ok: false; message: string } {
  const { existing, scope, now } = ctx;
  const check_in = draftCheckIn(draft);
  const raw = {
    ...(existing ?? { user_id: ctx.userId, id: ctx.id, recorded_at: now, created_at: now, workspace: scope.workspace, account_id: scope.account_id,
      practice_session_id: scope.practice_session_id, market_at: scope.market_at, attachment_ids: [], tags: [] }),
    kind: draft.kind, title: draft.title, body: draft.body, refs: [...draft.refs], check_in, updated_at: now,
  };
  const parsed = parseJournalEntry(raw);
  return parsed.ok ? { ok: true, entry: parsed.value } : { ok: false, message: parsed.message };
}
