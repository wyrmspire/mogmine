// #174: AI-operable command layer over the persistence contract (docs/26 §6).
// Typed create / read / list / update / archive / remove for every collection type, and read / write for the
// singletons. No React, no DOM, no route: a script or agent can call it directly, and so can the UI.
// Every write is validated here through the existing lib sanitizers first. An invalid record fails closed with
// `invalid` and nothing is written. Money is never rounded or coerced here (Guardrail 4).
import type {
  CollectionKey, CollectionRecordTypes, CollectionRepository, JournalRepositories, ListQuery, PersistErrorCode,
  PersistResult, RecordId, RecordTypeKey, SingletonKey, SingletonRecordTypes, SingletonRepository, Stored, UserId, WriteOptions,
} from "../persistence/contract.ts";
import { RECORD_CONTRACTS, contractFor } from "../persistence/registry.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { accountEnvironment, type TradingAccount } from "../accounts.ts";
import { resolveRSize } from "../r-size.ts";
import { sanitizeMoodRecords, sanitizeRegistry } from "../mood.ts";
import { sanitizeCandidates } from "../mood-store-sanitize.ts";
import { sanitizePlaybook } from "../playbooks-sanitize.ts";
import { sanitizeDrillRecord } from "../drills-sanitize.ts";
import { sanitizeTvPositionEvent } from "../tv-positions/events.ts";
import { sanitizeDismissal } from "../calls-sanitize.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { sessionDate } from "../session.ts";
import type { DailyReview } from "../daily-review.ts";
import { reviewScopeKey } from "../daily-review-sanitize.ts";
import { sanitizePracticeSession } from "../practice-sessions.ts";
import { parseJournalEntry } from "../journal-entries.ts";
import { parseGoal } from "../goals.ts";
import { parseWeekReview } from "../week-reviews.ts";
import { parseMemoryEntry } from "../memory.ts";
import { sanitizeResearchProject } from "../strategy-lab/projects.ts";
import { PROMPT_LIBRARY_SCHEMA } from "../discretionary-prompts.ts";
import type { PromptLibraryV1 } from "../discretionary-prompts.ts";
import { sanitizeTagRegistry } from "../tag-registry.ts";
import {
  accountParser, bad, balanceCheckParser, callParser, dailyReviewParser, derivedFieldIn, good, isObject,
  one, oneOfList, parseChallengeRecord, parseTrade, planParser, withFrozenRSize, withoutDerived,
  type Parsed, type Parser,
} from "./journal-command-helpers.ts";

export { parseChallengeRecord };

/** Mood writes refuse out-of-range scores by name instead of letting the storage sanitizer clamp
 * them into [0, 1] (Wave 25-D): a score the client sent is stored as sent or the write fails —
 * it is never silently rewritten. The check runs on the raw payload, before sanitizeMoodRecords;
 * the sanitizer's own clamp stays only for legacy rows read back from storage, where dropping a
 * whole record over one spoke would lose the record. */
const moodRecordParser: Parser<CollectionRecordTypes["mood_records"]> = (raw) => {
  if (isObject(raw) && isObject(raw.scores)) {
    for (const [spoke, value] of Object.entries(raw.scores)) {
      if (value === null) continue;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
        const got = typeof value === "number" ? String(value) : typeof value;
        return bad(`Mood score for "${spoke}" must be a number between 0 and 1 (got ${got}). Scores are stored as sent or refused, never clamped.`);
      }
    }
  }
  return oneOfList(sanitizeMoodRecords, "This mood record is missing its trade, source or scores.")(raw);
};

/** Validation for every collection type. Each entry is the existing sanitizer for that record. */
const COLLECTION_PARSERS: { [K in CollectionKey]: Parser<CollectionRecordTypes[K]> } = {
  trades: parseTrade,
  mood_records: moodRecordParser,
  mood_candidates: oneOfList(sanitizeCandidates, "This spoke candidate needs a label and trade ids."),
  accounts: accountParser,
  balance_checks: balanceCheckParser,
  challenges: parseChallengeRecord,
  playbooks: one(sanitizePlaybook, "A playbook needs an id, a name and a list of rules."),
  plans: planParser,
  drills: one(sanitizeDrillRecord, "A drill record needs a trade, a kind, an answer and a time."),
  calls: callParser,
  prompt_dismissals: one(sanitizeDismissal, "A dismissal needs a trade, a prompt, a reason and a time."),
  daily_reviews: dailyReviewParser,
  lab_projects: one(sanitizeResearchProject, "A research project needs an id, a name, an R size and a status."),
  journal_entries: parseJournalEntry,
  goals: parseGoal,
  memories: parseMemoryEntry,
  week_reviews: parseWeekReview,
  tv_position_events: one(sanitizeTvPositionEvent, "A TV position event needs an id, a received time, a body hash and the raw body."),
  practice_sessions: one(sanitizePracticeSession, "A Practice session needs an id, a Practice account, a market date and a cursor time in that session."),
};

/** Singletons: one document per owner. Prompt library has no sanitizer yet, so only its shape is checked. */
const SINGLETON_PARSERS: { [K in SingletonKey]: Parser<SingletonRecordTypes[K]> } = {
  prefs: (raw) => {
    if (!isObject(raw)) return bad("Preferences must be an object.");
    if (raw.riskBudgetUsd !== undefined
      && (typeof raw.riskBudgetUsd !== "number" || !Number.isFinite(raw.riskBudgetUsd)
        || raw.riskBudgetUsd < 10 || raw.riskBudgetUsd > 100_000)) {
      return bad("Risk budget must be between $10 and $100,000.");
    }
    return good(sanitizePrefs(raw));
  },
  mood_registry: (raw) => (isObject(raw) ? good(sanitizeRegistry(raw)) : bad("The mood spoke registry must be an object.")),
  tag_registry: (raw) => (isObject(raw) ? good(sanitizeTagRegistry(raw)) : bad("The tag registry must be an object.")),
  prompt_library: (raw) => isObject(raw) && raw.schema === PROMPT_LIBRARY_SCHEMA && Array.isArray(raw.prompts) && typeof raw.seeds_version === "number"
    ? good(raw as unknown as PromptLibraryV1) : bad("The prompt library has an unknown schema."),
};

/**
 * Narrowing for agent list reads (docs/07 §3.5). `from` and `to` bound the entry time, both inclusive. `session_date`
 * is the trading day of the entry (`sessionDate`, 18:00 ET rollover), so an evening trade sits on the next day.
 */
export interface AgentListFilters {
  session_date?: string;
  from?: string;
  to?: string;
  account_id?: string;
  playbook_id?: string;
  /** Journal entries only: trading / practice / lab. */
  workspace?: string;
  /** Journal entries and trades: the one practice pass (practice_sessions id) the record belongs to. */
  practice_session_id?: string;
}

/** The filters each collection supports. Any other filter on a collection is refused, never silently ignored. */
const FILTERS_BY_COLLECTION: Partial<Record<CollectionKey, ReadonlyArray<keyof AgentListFilters>>> = {
  trades: ["session_date", "from", "to", "account_id", "playbook_id", "practice_session_id"],
  plans: ["session_date"],
  daily_reviews: ["session_date"],
  // Pass recovery: a fresh reviewer starting from the pass must reach an old unfinished decision
  // without its id, so workspace/account/pass narrow the read itself, before any limit.
  journal_entries: ["workspace", "account_id", "practice_session_id"],
};

/** Filters that are exact record fields: pushed into the repository read, before offset/limit. */
const FIELD_FILTERS: ReadonlyArray<keyof AgentListFilters> = ["workspace", "account_id", "practice_session_id"];

export interface JournalCommands {
  create<K extends CollectionKey>(key: K, raw: unknown): Promise<PersistResult<Stored<CollectionRecordTypes[K]>>>;
  read<K extends CollectionKey>(key: K, id: RecordId): Promise<PersistResult<Stored<CollectionRecordTypes[K]>>>;
  list<K extends CollectionKey>(key: K, query?: ListQuery): Promise<PersistResult<CollectionRecordTypes[K][]>>;
  /**
   * Read-only: `list` narrowed by the agent filters. Exact-field filters (workspace, account, practice pass)
   * narrow the repository read itself, before offset/limit; the rest apply to the rows read. Either way
   * `limit` counts matching rows only. With no filter set this is `list`.
   */
  listFiltered<K extends CollectionKey>(key: K, query?: ListQuery, filters?: AgentListFilters): Promise<PersistResult<CollectionRecordTypes[K][]>>;
  /** Shallow patch over the stored record, re-validated as a whole. Fails with `conflict` if the row changed since it was read. */
  update<K extends CollectionKey>(key: K, id: RecordId, patch: Record<string, unknown>, options?: WriteOptions): Promise<PersistResult<Stored<CollectionRecordTypes[K]>>>;
  /** Sets `archived` on types whose delete policy is `archive` (accounts, playbooks). */
  archive<K extends CollectionKey>(key: K, id: RecordId): Promise<PersistResult<Stored<CollectionRecordTypes[K]>>>;
  /** Hard delete. Archive-policy types return `forbidden`. Children with `cascade_parent` (e.g. a trade's drills) go first. */
  remove<K extends CollectionKey>(key: K, id: RecordId): Promise<PersistResult<void>>;
  readSingleton<K extends SingletonKey>(key: K): Promise<PersistResult<Stored<SingletonRecordTypes[K]> | null>>;
  writeSingleton<K extends SingletonKey>(key: K, raw: unknown, options?: WriteOptions): Promise<PersistResult<Stored<SingletonRecordTypes[K]>>>;
}

/**
 * Build the command set over one owner's repositories. `owner` is `DEFAULT_OWNER_USER_ID` on this device and the
 * signed-in `auth.uid()` on Supabase. Records may carry that same owner or the device default, never a foreign one.
 */
export function createJournalCommands(repos: JournalRepositories, owner: UserId = DEFAULT_OWNER_USER_ID, opts: { now?: () => number } = {}): JournalCommands {
  const now = opts.now ?? Date.now;
  /** Create and update check trade times against the clock (UX-09). Archive only reads and keeps the stored times. */
  const parseAt = <K extends CollectionKey>(key: K, raw: unknown): Parsed<CollectionRecordTypes[K]> =>
    key === "trades" ? (parseTrade(raw, now()) as Parsed<CollectionRecordTypes[K]>) : COLLECTION_PARSERS[key](raw);
  const fail = <T>(code: PersistErrorCode, message: string, recordType?: RecordTypeKey, id?: RecordId): PersistResult<T> => ({ ok: false, error: { code, message, recordType, id } });
  const repoFor = <K extends CollectionKey>(key: K) => repos[key] as CollectionRepository<CollectionRecordTypes[K]>;
  const idOf = (record: unknown): RecordId => (isObject(record) && typeof record.id === "string" ? record.id : "");

  /** The accounts and default prefs an R size is resolved against. Either read failing fails the write. */
  async function rSizeInputs(): Promise<PersistResult<{ accounts: TradingAccount[]; prefs: Parameters<typeof resolveRSize>[2] }>> {
    const accounts = await repos.accounts.list(owner);
    if (!accounts.ok) return accounts;
    const prefs = await repos.prefs.get(owner);
    if (!prefs.ok) return prefs;
    return { ok: true, value: { accounts: accounts.value, prefs: prefs.value?.record ?? null } };
  }

  /** Records of owned types must carry the caller's owner (or the device default), and are stamped with it. */
  function ownedBy<T>(key: RecordTypeKey, record: T): Parsed<T> {
    if (contractFor(key).ownership !== "user_id") return good(record);
    const carried = (record as { user_id?: unknown }).user_id;
    if (carried !== undefined && carried !== owner && carried !== DEFAULT_OWNER_USER_ID) {
      return bad("This record belongs to another owner.");
    }
    return good({ ...record, user_id: owner } as T);
  }

  /** Q-3 / docs/06 rule 5: one daily review per (session_date, account_id, practice pass). Another on that scope is a conflict. */
  async function reviewScopeClash(review: DailyReview): Promise<PersistResult<never> | null> {
    const rows = await repoFor("daily_reviews").list(owner);
    if (!rows.ok) return rows;
    const clash = rows.value.find((row) => row.id !== review.id && reviewScopeKey(row) === reviewScopeKey(review));
    return clash ? fail("conflict", `A daily review for ${review.session_date} already exists (${clash.id}).`, "daily_reviews", clash.id) : null;
  }

  async function write<K extends CollectionKey>(key: K, parsed: CollectionRecordTypes[K], expectedUpdatedAt?: string) {
    const stamped = ownedBy<CollectionRecordTypes[K]>(key, parsed);
    if (!stamped.ok) return fail<Stored<CollectionRecordTypes[K]>>("forbidden", stamped.message, key, idOf(parsed));
    return repoFor(key).put(owner, stamped.value, expectedUpdatedAt ? { expectedUpdatedAt } : undefined);
  }

  const commands: JournalCommands = {
    async create(key, raw) {
      if (key === "tv_position_events") return fail("forbidden", "TV position events are staged by the TradingView webhook and cannot be created through the records API.", key, idOf(raw));
      const derived = derivedFieldIn(key, raw);
      if (derived) return fail("forbidden", `${derived} is derived and cannot be stored.`, key, idOf(raw));
      // Owned types are stamped with the caller's owner at write (ownedBy), but a sanitizer may
      // require user_id up front (practice_sessions does), so an absent one is stamped before
      // parsing. A present foreign user_id still parses and is refused by ownedBy below.
      const toParse = isObject(raw) && contractFor(key).ownership === "user_id" && raw.user_id === undefined
        ? { ...raw, user_id: owner }
        : raw;
      const parsed = parseAt(key, toParse);
      if (!parsed.ok) return fail("invalid", parsed.message, key, idOf(raw));
      const existing = await repoFor(key).get(owner, idOf(parsed.value));
      if (existing.ok) return fail("conflict", `A ${key} record with this id already exists.`, key, idOf(parsed.value));
      if (existing.error.code !== "not_found") return existing;
      if (key === "daily_reviews") {
        const clash = await reviewScopeClash(parsed.value as DailyReview);
        if (clash) return clash;
      }
      if (key !== "trades") return write(key, parsed.value);
      const inputs = await rSizeInputs();
      if (!inputs.ok) return inputs;
      const frozen = withFrozenRSize(parsed.value as TradeRecord, inputs.value);
      return write(key, frozen as CollectionRecordTypes[typeof key]);
    },

    read(key, id) {
      return repoFor(key).get(owner, id);
    },

    list(key, query) {
      return repoFor(key).list(owner, query);
    },

    async listFiltered(key, query, filters) {
      const active = (Object.keys(filters ?? {}) as Array<keyof AgentListFilters>).filter((name) => filters?.[name] !== undefined);
      if (active.length === 0) return repoFor(key).list(owner, query);
      const supported: ReadonlyArray<keyof AgentListFilters> = FILTERS_BY_COLLECTION[key] ?? [];
      const refused = active.find((name) => !supported.includes(name));
      if (refused) return fail("invalid", `${refused} is not a filter on ${key}.`, key);
      const fieldEquals: Record<string, string> = {};
      for (const name of FIELD_FILTERS) {
        const value = filters?.[name];
        if (value !== undefined) fieldEquals[name] = value;
      }
      const rest = active.filter((name) => !FIELD_FILTERS.includes(name));
      if (rest.length === 0) {
        // Bounded scoped read: the repository filters by workspace/account/pass before offset/limit,
        // so an old entry in a small pass survives however large the rest of the journal grows.
        return repoFor(key).list(owner, { ...query, fieldEquals });
      }
      // Remaining filters are computed (session date, entry-time window, playbook): read the
      // field-narrowed rows, apply them, then offset/limit counts rows that match.
      const rows = await repoFor(key).list(owner, { ...query, limit: undefined, offset: undefined, fieldEquals });
      if (!rows.ok) return rows;
      const from = filters?.from === undefined ? undefined : Date.parse(filters.from);
      const to = filters?.to === undefined ? undefined : Date.parse(filters.to);
      const matches = (row: unknown): boolean => {
        if (!isObject(row)) return false;
        if (filters?.session_date !== undefined && (key === "trades" ? sessionDate(String(row.entry_time)) : row.session_date) !== filters.session_date) return false;
        if (from !== undefined || to !== undefined) {
          const at = Date.parse(String(row.entry_time));
          if (from !== undefined && !(at >= from)) return false;
          if (to !== undefined && !(at <= to)) return false;
        }
        if (filters?.account_id !== undefined && row.account_id !== filters.account_id) return false;
        if (filters?.playbook_id !== undefined && row.playbook_id !== filters.playbook_id) return false;
        if (filters?.workspace !== undefined && row.workspace !== filters.workspace) return false;
        if (filters?.practice_session_id !== undefined && row.practice_session_id !== filters.practice_session_id) return false;
        return true;
      };
      const matched = (rows.value as unknown[]).filter(matches);
      const start = Math.max(0, Math.floor(query?.offset ?? 0));
      const limited = matched.slice(start, query?.limit === undefined ? undefined : start + Math.max(0, query.limit));
      return { ok: true, value: limited as CollectionRecordTypes[typeof key][] };
    },

    async update(key, id, patch, options) {
      if (key === "tv_position_events") return fail("forbidden", "TV position events are staged by the TradingView webhook and cannot be edited through the records API.", key, id);
      const derived = derivedFieldIn(key, patch);
      if (derived) return fail("forbidden", `${derived} is derived and cannot be stored.`, key, id);
      const current = await repoFor(key).get(owner, id);
      if (!current.ok) return current;
      if (options?.expectedUpdatedAt && current.value.meta.updated_at !== options.expectedUpdatedAt) {
        return fail("conflict", "This record changed somewhere else. Reload and try again.", key, id);
      }
      const expectedUpdatedAt = options?.expectedUpdatedAt ?? current.value.meta.updated_at;
      // A stored risk_cents may be stale once entry, stop or quantity change. Unless the patch sets it, drop it so
      // the recomputed value is checked instead of the old one.
      const base = key === "trades" && !("risk_cents" in patch) ? { ...current.value.record, risk_cents: undefined } : current.value.record;
      const candidate = withoutDerived(key, { ...base, ...patch, id });
      const parsed = parseAt(key, candidate);
      if (!parsed.ok) return fail("invalid", parsed.message, key, id);
      // W10: an account's environment is fixed once created, so its history never moves between Trading and Practice.
      if (key === "accounts" && accountEnvironment(current.value.record as TradingAccount) !== accountEnvironment(parsed.value as TradingAccount)) {
        return fail("invalid", "An account can't move between Trading and Practice. Create a new account instead.", key, id);
      }
      if (key === "daily_reviews") {
        const before = current.value.record as DailyReview;
        const after = parsed.value as DailyReview;
        const scopeChanged = reviewScopeKey(before) !== reviewScopeKey(after);
        const clash = scopeChanged ? await reviewScopeClash(after) : null;
        if (clash) return clash;
      }
      if (key !== "trades") return write(key, parsed.value, expectedUpdatedAt);
      const trade = parsed.value as TradeRecord;
      const accountChanged = "account_id" in patch && patch.account_id !== (current.value.record as TradeRecord).account_id;
      if (!accountChanged && trade.r_size_cents != null) {
        return write(key, trade as CollectionRecordTypes[typeof key], expectedUpdatedAt);
      }
      const inputs = await rSizeInputs();
      if (!inputs.ok) return inputs;
      const frozen = withFrozenRSize(trade, inputs.value, accountChanged);
      return write(key, frozen as CollectionRecordTypes[typeof key], expectedUpdatedAt);
    },

    async archive(key, id) {
      if (contractFor(key).deletePolicy !== "archive") return fail("forbidden", `${key} records are removed, not archived.`, key, id);
      const current = await repoFor(key).get(owner, id);
      if (!current.ok) return current;
      const candidate = withoutDerived(key, { ...current.value.record, archived: true, id });
      const parsed = COLLECTION_PARSERS[key](candidate);
      if (!parsed.ok) return fail("invalid", parsed.message, key, id);
      // A record whose sanitizer refuses to archive it (the impulse playbook) must fail before any write.
      if ((parsed.value as { archived?: unknown }).archived !== true) return fail("invalid", "This record cannot be archived.", key, id);
      return write(key, parsed.value, current.value.meta.updated_at);
    },

    async remove(key, id) {
      if (key === "tv_position_events") return fail("forbidden", "TV position events are staged by the TradingView webhook and cannot be deleted through the records API.", key, id);
      if (contractFor(key).deletePolicy === "archive") return fail("forbidden", "This record is archived, not deleted. Archive it instead.", key, id);
      // Children go first, so a failed cascade can be retried while the parent still exists.
      for (const child of RECORD_CONTRACTS.filter((entry) => entry.parent === key && entry.deletePolicy === "cascade_parent")) {
        const childRepo = repos[child.key as CollectionKey] as unknown as CollectionRepository<{ id: RecordId }>;
        const children = await childRepo.list(owner, { parentId: id, includeSamples: true, includeArchived: true });
        if (!children.ok) return fail(children.error.code, children.error.message, child.key, id);
        for (const row of children.value) {
          const removed = await childRepo.remove(owner, row.id);
          if (!removed.ok) return removed;
        }
      }
      return repoFor(key).remove(owner, id);
    },

    readSingleton(key) { return repos[key].get(owner) as Promise<PersistResult<Stored<SingletonRecordTypes[typeof key]> | null>>; },

    async writeSingleton(key, raw, options) {
      const parsed = SINGLETON_PARSERS[key](raw);
      if (!parsed.ok) return fail("invalid", parsed.message, key);
      const stamped = ownedBy(key, parsed.value);
      if (!stamped.ok) return fail("forbidden", stamped.message, key);
      return (repos[key] as SingletonRepository<SingletonRecordTypes[typeof key]>).put(owner, stamped.value, options);
    },
  };
  return commands;
}
