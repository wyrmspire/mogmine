// W12 lane M: pure memory state transitions for the Memory screen. No React, no storage. Every result passes
// `parseMemoryEntry`, so a transition can never produce a record the stores or the API would refuse.
// Rules (docs/33 §5): the trader may confirm, reject, supersede or archive anything; a trader confirmation says so.
import {
  MEMORY_LIMITS, effectiveStatus, parseMemoryEntry, type MemoryEntry, type MemoryKind, type MemoryScope,
} from "./memory.ts";
import { accept, refuse, type Checked, type RecordRef } from "./record-ref.ts";
import { isSwipePlan } from "./swipe/lab-tags.ts";

export interface MemoryEdit {
  kind?: MemoryKind;
  title?: string;
  body?: string;
  scope?: MemoryScope;
  evidence?: RecordRef[];
  tags?: string[];
  review_after?: string | null;
}

export interface MemoryNew extends MemoryEdit { kind: MemoryKind; title: string; body: string }

/** Never earlier than `created_at`, so a skewed clock cannot make `updated_at` invalid. */
const stamp = (entry: MemoryEntry, now: string): string => (now < entry.created_at ? entry.created_at : now);

/** Trader confirms a candidate, or takes over an entry the agent confirmed. */
export function confirmMemory(entry: MemoryEntry, now: string): Checked<MemoryEntry> {
  if (entry.archived) return refuse("An archived memory cannot be confirmed.");
  if (entry.status === "superseded" || entry.status === "rejected") return refuse(`A ${entry.status} memory cannot be confirmed. Add a new one instead.`);
  if (entry.status === "confirmed" && entry.confirmed_by === "trader") return refuse("You already confirmed this memory.");
  return parseMemoryEntry({ ...entry, status: "confirmed", confirmed_by: "trader", confirmation_basis: "trader", confirmed_at: now, updated_at: stamp(entry, now) });
}

/** Trader rejects a candidate or a confirmed memory. Rejected entries stay on record, collapsed. */
export function rejectMemory(entry: MemoryEntry, now: string): Checked<MemoryEntry> {
  if (entry.status === "rejected" || entry.status === "superseded") return refuse(`This memory is already ${entry.status}.`);
  return parseMemoryEntry({ ...entry, status: "rejected", updated_at: stamp(entry, now) });
}

/** Archive in place (the store archives, never deletes). */
export function archiveMemoryEntry(entry: MemoryEntry, now: string): Checked<MemoryEntry> {
  if (entry.archived) return refuse("This memory is already archived.");
  return parseMemoryEntry({ ...entry, archived: true, updated_at: stamp(entry, now) });
}

/**
 * Edit = a new version. The new entry supersedes the old one (version + 1, `supersedes_id`); the old one becomes
 * `superseded`. A trader edit of a confirmed memory is confirmed by the trader; an edited candidate stays a candidate.
 */
export function editMemory(
  entry: MemoryEntry, edit: MemoryEdit, now: string, newId: string,
): Checked<{ next: MemoryEntry; previous: MemoryEntry }> {
  if (entry.archived) return refuse("An archived memory cannot be edited.");
  if (entry.status === "superseded" || entry.status === "rejected") return refuse(`A ${entry.status} memory cannot be edited.`);
  if (newId === entry.id) return refuse("The new version needs a new id.");
  const confirmed = entry.status === "confirmed";
  const next = parseMemoryEntry({
    ...entry, ...definedOnly(edit), id: newId, version: entry.version + 1, supersedes_id: entry.id,
    status: confirmed ? "confirmed" : "candidate",
    confirmed_at: confirmed ? now : null, confirmed_by: confirmed ? "trader" : null, confirmation_basis: confirmed ? "trader" : null,
    provenance: { source: "trader", at: now }, created_at: now, updated_at: now, archived: undefined,
  });
  if (!next.ok) return next;
  const previous = parseMemoryEntry({ ...entry, status: "superseded", updated_at: stamp(entry, now) });
  return previous.ok ? accept({ next: next.value, previous: previous.value }) : previous;
}

/** A memory the trader writes by hand: already confirmed, by the trader. */
export function createManualMemory(input: MemoryNew, userId: string, now: string, id: string): Checked<MemoryEntry> {
  return parseMemoryEntry({
    ...definedOnly(input), id, user_id: userId, scope: input.scope ?? {}, evidence: input.evidence ?? [], tags: input.tags ?? [],
    status: "confirmed", confirmed_at: now, confirmed_by: "trader", confirmation_basis: "trader", provenance: { source: "trader", at: now },
    version: 1, supersedes_id: null, created_at: now, updated_at: now,
  });
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

/** Quiet affordance: the agent confirmed this, the trader has not. */
export const needsOwnConfirmation = (entry: MemoryEntry): boolean =>
  entry.status === "confirmed" && entry.confirmed_by === "agent";

const BASIS_LABELS = { trader: "trader", verified_procedure: "verified procedure", deterministic: "deterministic calculation" } as const;
/** Why a confirmed memory counts, for the card. */
export const basisLabel = (entry: MemoryEntry): string | null =>
  entry.status === "confirmed" && entry.confirmation_basis ? `Basis: ${BASIS_LABELS[entry.confirmation_basis]}` : null;

/** Journal entry to lesson candidate (docs/34 P1-7): written by the trader, evidence = the entry. */
export function lessonFromJournalEntry(entry: { id: string; title?: string; body: string; refs?: readonly RecordRef[] }, userId: string, now: string, id: string): Checked<MemoryEntry> {
  const first = entry.body.trim().split("\n")[0] ?? "";
  const title = (entry.title?.trim() || first).slice(0, MEMORY_LIMITS.title) || "Lesson from my journal";
  // Astra Q3 (2026-12-21): the entry already carries its links (refs); keep them as lesson evidence after the
  // journal link, de-duplicated, truncated to the evidence cap so a full 50-ref entry is kept, not refused.
  const seen = new Set<string>();
  const evidence: RecordRef[] = [];
  for (const ref of [{ type: "journal_entries", id: entry.id } as RecordRef, ...(entry.refs ?? [])]) {
    const key = `${ref.type}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    evidence.push({ type: ref.type, id: ref.id });
    if (evidence.length >= MEMORY_LIMITS.evidence) break;
  }
  return parseMemoryEntry({
    id, user_id: userId, kind: "lesson", title, body: entry.body.slice(0, MEMORY_LIMITS.body), scope: {}, status: "candidate",
    evidence, tags: [], provenance: { source: "trader", at: now },
    version: 1, supersedes_id: null, confirmed_at: null, confirmed_by: null, created_at: now, updated_at: now,
  });
}

export type MemoryGroup = "review" | "confirmed" | "closed";
export interface MemoryFilter { kind?: MemoryKind | "all"; scope?: "all" | "workspace" | "account" | "playbook" }

export const groupOf = (entry: MemoryEntry): MemoryGroup =>
  effectiveStatus(entry) === "candidate" ? "review" : entry.status === "confirmed" ? "confirmed" : "closed";

function matchesFilter(entry: MemoryEntry, filter: MemoryFilter): boolean {
  if (filter.kind && filter.kind !== "all" && entry.kind !== filter.kind) return false;
  if (!filter.scope || filter.scope === "all") return true;
  const key = filter.scope === "workspace" ? "workspace" : filter.scope === "account" ? "account_id" : "playbook_id";
  return entry.scope[key] != null;
}

/** Visible entries by group, newest first. Archived entries, and swipe campaigns and ideas (the Swipe Lab shows those), are left out. */
export function groupMemories(entries: readonly MemoryEntry[], filter: MemoryFilter = {}): Record<MemoryGroup, MemoryEntry[]> {
  const groups: Record<MemoryGroup, MemoryEntry[]> = { review: [], confirmed: [], closed: [] };
  for (const entry of entries) if (!entry.archived && !isSwipePlan(entry) && matchesFilter(entry, filter)) groups[groupOf(entry)].push(entry);
  for (const list of Object.values(groups)) list.sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0));
  return groups;
}

export function provenanceLabel(entry: MemoryEntry): string {
  const date = entry.provenance.at.slice(0, 10);
  return entry.provenance.source === "agent" ? `Proposed by your agent · ${date}` : `You · ${date}`;
}

export function confirmerLabel(entry: MemoryEntry): string | null {
  if (entry.status !== "confirmed") return null;
  return entry.confirmed_by === "agent" ? "Confirmed by your agent" : "Confirmed by you";
}

export { MEMORY_LIMITS };
