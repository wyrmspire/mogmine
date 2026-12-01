// W12 learning loop: durable lessons and procedures the trader and the agent build up. An agent may only propose a
// `candidate`; confirming, rejecting and superseding are trader actions. A revision is a new entry with
// `supersedes_id`. Frozen contract: docs/33 §4. Synced as `mogmine_memories`; archives, never deletes.
import {
  accept, checkRefs, checkStringList, checkText, isIsoDate, isObject, isoInstant, isRecordId, refuse,
  type Checked, type RecordRef,
} from "./record-ref.ts";

export const MEMORY_KINDS = ["procedure", "strategy", "preference", "observation", "lesson", "hypothesis", "decision"] as const;
export const MEMORY_STATUSES = ["candidate", "confirmed", "superseded", "rejected"] as const;
export const MEMORY_WORKSPACES = ["trading", "practice", "lab"] as const;
export const MEMORY_SOURCES = ["agent", "trader"] as const;
export const MEMORY_CONFIRMERS = ["agent", "trader"] as const;
export const MEMORY_CONFIRMATION_BASES = ["trader", "verified_procedure", "deterministic"] as const;
export type MemoryConfirmationBasis = (typeof MEMORY_CONFIRMATION_BASES)[number];
export type MemoryConfirmer = (typeof MEMORY_CONFIRMERS)[number];
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export const MEMORY_LIMITS = { title: 200, body: 10_000, evidence: 50, tags: 30, tagLength: 60, scopeText: 100 } as const;

export interface MemoryScope {
  workspace?: (typeof MEMORY_WORKSPACES)[number];
  account_id?: string;
  playbook_id?: string;
  skill?: string;
  api_version?: string;
}

export interface MemoryProvenance { source: (typeof MEMORY_SOURCES)[number]; token_prefix?: string; at: string }

export interface MemoryEntry {
  id: string;
  user_id: string;
  kind: MemoryKind;
  title: string;
  body: string;
  scope: MemoryScope;
  status: MemoryStatus;
  evidence: RecordRef[];
  provenance: MemoryProvenance;
  /** 1, 2, ...; a revision is a new entry with `supersedes_id`. */
  version: number;
  supersedes_id?: string | null;
  confirmed_at?: string | null;
  /** Who confirmed it. Agents may confirm and later edit their own confirmations; a trader confirmation is read-only to agents. Absent on a confirmed entry reads as trader. */
  confirmed_by?: MemoryConfirmer | null;
  /** Why it counts as confirmed (docs/34 §3): the trader, a verified procedure, or a deterministic observation with evidence. Absent on older entries. */
  confirmation_basis?: MemoryConfirmationBasis | null;
  /** ISO date or time: re-check when stale. */
  review_after?: string | null;
  tags: string[];
  created_at: string;
  updated_at: string;
  archived?: boolean;
}

/**
 * Authority tiers (docs/34 §3): which kinds an agent confirmation may cover at all, and the basis it would carry.
 * Null when only the trader may confirm (strategy, preference, lesson, hypothesis, decision). Both agent tiers need
 * at least one evidence ref: a confirmation with nothing behind it can never be verified. Eligibility is only the
 * structural floor — the agent write path additionally verifies the evidence before stamping a confirmation
 * (lib/agent/memory-verification.ts: refs must resolve, and a procedure needs a recorded successful operation).
 * Read paths cannot re-run that check, so an agent confirmation outside eligibility reads as a candidate.
 */
export function agentConfirmationBasis(kind: MemoryKind, evidenceCount: number): MemoryConfirmationBasis | null {
  if (evidenceCount < 1) return null;
  if (kind === "procedure") return "verified_procedure";
  if (kind === "observation") return "deterministic";
  return null;
}

/** Status as readers should treat it: an agent confirmation outside the tiers (older data) reads as a candidate. Never mutates. */
export function effectiveStatus(entry: Pick<MemoryEntry, "status" | "kind" | "evidence" | "confirmed_by">): MemoryStatus {
  if (entry.status === "confirmed" && entry.confirmed_by === "agent" && !agentConfirmationBasis(entry.kind, entry.evidence.length)) return "candidate";
  return entry.status;
}

function checkScope(value: unknown): Checked<MemoryScope> {
  if (value === undefined || value === null) return accept({});
  if (!isObject(value)) return refuse("scope must be an object.");
  const scope: MemoryScope = {};
  if (value.workspace != null) {
    const workspace = MEMORY_WORKSPACES.find((candidate) => candidate === value.workspace);
    if (!workspace) return refuse(`scope.workspace must be one of ${MEMORY_WORKSPACES.join(", ")}.`);
    scope.workspace = workspace;
  }
  for (const field of ["account_id", "playbook_id"] as const) {
    if (value[field] == null) continue;
    if (!isRecordId(value[field])) return refuse(`scope.${field} must be an id.`);
    scope[field] = value[field];
  }
  for (const field of ["skill", "api_version"] as const) {
    const text = checkText(value[field], `scope.${field}`, MEMORY_LIMITS.scopeText);
    if (!text.ok) return text;
    if (text.value) scope[field] = text.value;
  }
  return accept(scope);
}

function checkProvenance(value: unknown): Checked<MemoryProvenance> {
  if (!isObject(value)) return refuse("provenance is required: { source, at }.");
  const source = MEMORY_SOURCES.find((candidate) => candidate === value.source);
  const at = isoInstant(value.at);
  if (!source || !at) return refuse("provenance needs a source (agent or trader) and an ISO-8601 time `at`.");
  if (value.token_prefix != null && (typeof value.token_prefix !== "string" || !/^[A-Za-z0-9_-]{1,8}$/.test(value.token_prefix))) {
    return refuse("provenance.token_prefix must be at most 8 letters, digits, _ or -.");
  }
  return accept({ source, ...(typeof value.token_prefix === "string" ? { token_prefix: value.token_prefix } : {}), at });
}

/** Validates one memory entry and says why it refuses. Over-long text and over-full lists are refused, never truncated. */
export function parseMemoryEntry(raw: unknown): Checked<MemoryEntry> {
  if (!isObject(raw)) return refuse("A memory entry must be an object.");
  const { id, user_id } = raw;
  if (!isRecordId(id) || !isRecordId(user_id)) return refuse("A memory entry needs an id and an owner.");
  const kind = MEMORY_KINDS.find((value) => value === raw.kind);
  if (!kind) return refuse(`kind must be one of ${MEMORY_KINDS.join(", ")}.`);
  const status = MEMORY_STATUSES.find((value) => value === raw.status);
  if (!status) return refuse(`status must be one of ${MEMORY_STATUSES.join(", ")}.`);
  const title = checkText(raw.title, "title", MEMORY_LIMITS.title);
  if (!title.ok) return title;
  const body = checkText(raw.body, "body", MEMORY_LIMITS.body);
  if (!body.ok) return body;
  if (!title.value || !body.value) return refuse("A memory entry needs a title and a body.");
  const scope = checkScope(raw.scope);
  if (!scope.ok) return scope;
  const evidence = checkRefs(raw.evidence, "evidence", MEMORY_LIMITS.evidence);
  if (!evidence.ok) return evidence;
  const provenance = checkProvenance(raw.provenance);
  if (!provenance.ok) return provenance;
  if (typeof raw.version !== "number" || !Number.isSafeInteger(raw.version) || raw.version < 1) return refuse("version must be a whole number, 1 or more.");
  if (raw.supersedes_id != null && (!isRecordId(raw.supersedes_id) || raw.supersedes_id === id)) return refuse("supersedes_id must be the id of another memory entry.");
  const confirmed_at = raw.confirmed_at == null ? null : isoInstant(raw.confirmed_at);
  if (raw.confirmed_at != null && !confirmed_at) return refuse("confirmed_at must be an ISO-8601 time.");
  if (status === "confirmed" && !confirmed_at) return refuse("A confirmed entry needs confirmed_at.");
  if (status === "candidate" && confirmed_at) return refuse("A candidate cannot have confirmed_at.");
  const confirmer = raw.confirmed_by == null ? null : MEMORY_CONFIRMERS.find((value) => value === raw.confirmed_by) ?? null;
  if (raw.confirmed_by != null && !confirmer) return refuse(`confirmed_by must be one of ${MEMORY_CONFIRMERS.join(", ")}.`);
  if (confirmer && !confirmed_at) return refuse("confirmed_by needs confirmed_at.");
  const basis = raw.confirmation_basis == null ? null : MEMORY_CONFIRMATION_BASES.find((value) => value === raw.confirmation_basis) ?? null;
  if (raw.confirmation_basis != null && !basis) return refuse(`confirmation_basis must be one of ${MEMORY_CONFIRMATION_BASES.join(", ")}.`);
  const review = raw.review_after == null ? null : isIsoDate(raw.review_after) ? raw.review_after : isoInstant(raw.review_after);
  if (raw.review_after != null && !review) return refuse("review_after must be an ISO date (YYYY-MM-DD) or time.");
  const tags = checkStringList(raw.tags, "tags", MEMORY_LIMITS.tags, MEMORY_LIMITS.tagLength);
  if (!tags.ok) return tags;
  const created_at = isoInstant(raw.created_at);
  const updated_at = isoInstant(raw.updated_at);
  if (!created_at || !updated_at || updated_at < created_at) return refuse("created_at and updated_at must be ISO-8601 times, updated_at not before created_at.");

  return accept({
    id, user_id, kind, title: title.value, body: body.value, scope: scope.value, status, evidence: evidence.value,
    provenance: provenance.value, version: raw.version, supersedes_id: raw.supersedes_id == null ? null : (raw.supersedes_id as string),
    confirmed_at, confirmed_by: confirmer, confirmation_basis: status === "confirmed" ? basis : null, review_after: review, tags: tags.value, created_at, updated_at, ...(raw.archived === true ? { archived: true } : {}),
  });
}

export function sanitizeMemoryEntry(raw: unknown): MemoryEntry | null {
  const parsed = parseMemoryEntry(raw);
  return parsed.ok ? parsed.value : null;
}

/** Valid entries from a stored list; bad or duplicate rows are dropped. */
export function sanitizeMemoryEntries(raw: unknown): MemoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, MemoryEntry>();
  for (const value of raw) {
    const entry = sanitizeMemoryEntry(value);
    if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}
