// W12 learning loop: a journal entry is something the trader wrote (reflection, lesson, check-in...). Dual clock:
// `recorded_at` is when it was written, `market_at` the market moment it is about (e.g. a replay time).
// Frozen contract: docs/33 §4. Synced as `mogmine_journal_entries`; archives, never deletes.
import { isTradeOrigin, type TradeOrigin } from "./agent/provenance.ts";
import {
  accept, checkRefs, checkStringList, checkText, isObject, isoInstant, isRecordId, refuse,
  type Checked, type RecordRef,
} from "./record-ref.ts";

export const JOURNAL_ENTRY_KINDS = ["reflection", "observation", "lesson", "check_in", "preparation", "note"] as const;
export const JOURNAL_ENTRY_WORKSPACES = ["trading", "practice", "lab"] as const;
export type JournalEntryKind = (typeof JOURNAL_ENTRY_KINDS)[number];
export type JournalEntryWorkspace = (typeof JOURNAL_ENTRY_WORKSPACES)[number];

export const JOURNAL_ENTRY_LIMITS = { title: 200, body: 20_000, refs: 50, attachments: 20, tags: 30, tagLength: 60 } as const;

export type CheckInScale = 1 | 2 | 3 | 4 | 5;
export interface CheckIn { mood?: CheckInScale; energy?: CheckInScale; focus?: CheckInScale; sleep_hours?: number }

export interface JournalEntry {
  id: string;
  user_id: string;
  kind: JournalEntryKind;
  title?: string;
  /** May be empty only for a check_in. */
  body: string;
  /** ISO UTC: when the trader actually wrote it. */
  recorded_at: string;
  /** ISO UTC: the market moment it is about. */
  market_at?: string | null;
  workspace: JournalEntryWorkspace;
  account_id?: string | null;
  /** Only with an account. */
  practice_session_id?: string | null;
  refs: RecordRef[];
  /** Attachment ids (UUIDs in mogmine_plan_attachments or a future store). */
  attachment_ids: string[];
  check_in?: CheckIn;
  tags: string[];
  created_by?: TradeOrigin;
  created_at: string;
  updated_at: string;
  archived?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHECK_IN_SCALES = ["mood", "energy", "focus"] as const;

function checkCheckIn(value: unknown): Checked<CheckIn | undefined> {
  if (value === undefined || value === null) return accept(undefined);
  if (!isObject(value)) return refuse("check_in must be an object with mood, energy, focus and sleep_hours.");
  const out: CheckIn = {};
  for (const field of CHECK_IN_SCALES) {
    const raw = value[field];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 5) return refuse(`check_in.${field} must be a whole number from 1 to 5.`);
    out[field] = raw as CheckInScale;
  }
  const sleep = value.sleep_hours;
  if (sleep !== undefined && sleep !== null) {
    if (typeof sleep !== "number" || !Number.isFinite(sleep) || sleep < 0 || sleep > 24) return refuse("check_in.sleep_hours must be a number from 0 to 24.");
    out.sleep_hours = sleep;
  }
  return accept(Object.keys(out).length ? out : undefined);
}

/** Validates one journal entry and says why it refuses. Over-long text and over-full lists are refused, never truncated. */
export function parseJournalEntry(raw: unknown): Checked<JournalEntry> {
  if (!isObject(raw)) return refuse("A journal entry must be an object.");
  const { id, user_id } = raw;
  if (!isRecordId(id) || !isRecordId(user_id)) return refuse("A journal entry needs an id and an owner.");
  const kind = JOURNAL_ENTRY_KINDS.find((value) => value === raw.kind);
  if (!kind) return refuse(`kind must be one of ${JOURNAL_ENTRY_KINDS.join(", ")}.`);
  const workspace = JOURNAL_ENTRY_WORKSPACES.find((value) => value === raw.workspace);
  if (!workspace) return refuse(`workspace must be one of ${JOURNAL_ENTRY_WORKSPACES.join(", ")}.`);
  const title = checkText(raw.title, "title", JOURNAL_ENTRY_LIMITS.title);
  if (!title.ok) return title;
  const body = checkText(raw.body, "body", JOURNAL_ENTRY_LIMITS.body);
  if (!body.ok) return body;
  const recorded_at = isoInstant(raw.recorded_at);
  if (!recorded_at) return refuse("recorded_at must be an ISO-8601 UTC time (the moment the trader wrote it).");
  const market_at = raw.market_at == null ? null : isoInstant(raw.market_at);
  if (raw.market_at != null && !market_at) return refuse("market_at must be an ISO-8601 time when present.");
  const created_at = isoInstant(raw.created_at);
  const updated_at = isoInstant(raw.updated_at);
  if (!created_at || !updated_at || updated_at < created_at) return refuse("created_at and updated_at must be ISO-8601 times, updated_at not before created_at.");
  const account_id = raw.account_id == null ? null : raw.account_id;
  const practice_session_id = raw.practice_session_id == null ? null : raw.practice_session_id;
  if ((account_id !== null && !isRecordId(account_id)) || (practice_session_id !== null && !isRecordId(practice_session_id))) {
    return refuse("account_id and practice_session_id must be ids.");
  }
  if (practice_session_id && !account_id) return refuse("practice_session_id can only be set together with an account_id.");
  const refs = checkRefs(raw.refs, "refs", JOURNAL_ENTRY_LIMITS.refs);
  if (!refs.ok) return refs;
  const attachments = raw.attachment_ids === undefined || raw.attachment_ids === null ? [] : raw.attachment_ids;
  if (!Array.isArray(attachments) || attachments.some((item) => typeof item !== "string" || !UUID.test(item))) {
    return refuse("attachment_ids must be a list of attachment UUIDs.");
  }
  const attachment_ids = [...new Set(attachments as string[])];
  if (attachment_ids.length > JOURNAL_ENTRY_LIMITS.attachments) return refuse(`attachment_ids is limited to ${JOURNAL_ENTRY_LIMITS.attachments}.`);
  const check_in = checkCheckIn(raw.check_in);
  if (!check_in.ok) return check_in;
  const tags = checkStringList(raw.tags, "tags", JOURNAL_ENTRY_LIMITS.tags, JOURNAL_ENTRY_LIMITS.tagLength);
  if (!tags.ok) return tags;
  if (kind !== "check_in" && !body.value) return refuse("body is required (only a check_in may be empty).");
  if (kind === "check_in" && !body.value && !check_in.value) return refuse("An empty check_in needs at least one of mood, energy, focus or sleep_hours.");

  return accept({
    id, user_id, kind, ...(title.value ? { title: title.value } : {}), body: body.value, recorded_at, market_at, workspace,
    account_id, practice_session_id, refs: refs.value, attachment_ids, ...(check_in.value ? { check_in: check_in.value } : {}),
    tags: tags.value, ...(isTradeOrigin(raw.created_by) ? { created_by: raw.created_by } : {}),
    created_at, updated_at, ...(raw.archived === true ? { archived: true } : {}),
  });
}

export function sanitizeJournalEntry(raw: unknown): JournalEntry | null {
  const parsed = parseJournalEntry(raw);
  return parsed.ok ? parsed.value : null;
}

/** Valid entries from a stored list; bad or duplicate rows are dropped. */
export function sanitizeJournalEntries(raw: unknown): JournalEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, JournalEntry>();
  for (const value of raw) {
    const entry = sanitizeJournalEntry(value);
    if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}
