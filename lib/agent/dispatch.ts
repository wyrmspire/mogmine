// #185a: maps one parsed agent route onto the journal command layer (#174). Pure over the command interface: no SDK,
// no Next. The command layer decides what is valid and what is forbidden; this file only shapes the HTTP answer.
// #API-2a: `?include=derived` adds a `derived` block on trades and accounts. It is computed here, on read, and never
// stored (docs/07 §3.5, guardrail 11).
import type { CollectionKey, PersistError, PersistResult, SingletonKey } from "../persistence/contract.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { agentError, agentFail, agentOk, COLLECTION_KEYS, decodeRouteParam, isCollectionKey, isSingletonKey, SINGLETON_KEYS, statusFor } from "./http.ts";
import type { AgentListQuery } from "./http.ts";
import { buildVocabulary } from "./vocabulary.ts";
import { accountEnvironment, accountSummary, pnlCents } from "../accounts.ts";
import type { BalanceCheck, TradingAccount } from "../accounts.ts";
import { resolveRSize, resultR, riskCents, riskR } from "../r-size.ts";
import { holdSeconds, isOpen, normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { sessionDate } from "../session.ts";
import type { Prefs } from "../prefs-sanitize.ts";
import { EXECUTION_TAGS, PLAYBOOK_SEEDS, SETUP_TAGS } from "../playbooks.ts";
import { DEFAULT_TAG_REGISTRY, sanitizeTagRegistry } from "../tag-registry.ts";
import { isValidRSizeCents } from "../r-size.ts";
import { linkPracticePass, practiceLinkProblem, syncPassLinks } from "./practice-links.ts";
import { checkTradeWrite } from "./write-checks.ts";
import type { AgentWriteWarning, TradeWriteCheckResult, WriteCheckContext } from "./write-checks.ts";
import { DECISION_VERSION, writeDecision, versionMatches, isPlainObject, notFoundHint } from "./dispatch-helpers.ts";
import type { AccountDerived, TradeDerived } from "./dispatch-helpers.ts";
export { notFoundHint };
export type { AccountDerived, TradeDerived };
import { AGENT_NOTE_FIELDS, agentWriteProvenance, tradeOrigin } from "./provenance.ts";
import { withUntrustedTextMeta } from "./untrusted-text.ts";
import { checkLearningArchive, isLearningLoopType, prepareLearningCreate, prepareLearningUpdate } from "./learning-writes.ts";
import type { SuccessfulOperationLookup } from "./memory-verification.ts";
import { computeTradeExcursions, type CandleLoader } from "./trade-excursions.ts";
import { reduceTvPositionEvents } from "../tv-positions/reduce.ts";

export type AgentRoute =
  | { kind: "me" }
  | { kind: "vocabulary" }
  | { kind: "list"; type: CollectionKey; query: AgentListQuery }
  | { kind: "create"; type: CollectionKey; body: unknown }
  | { kind: "read"; type: CollectionKey; id: string; includeDerived?: boolean; includeExcursions?: boolean }
  | { kind: "remove" | "archive"; type: CollectionKey; id: string }
  | { kind: "update"; type: CollectionKey; id: string; body: unknown }
  | { kind: "tv_position_lifecycles" }
  | { kind: "readSingleton"; key: SingletonKey }
  | { kind: "writeSingleton"; key: SingletonKey; body: unknown };

/**
 * Optional inputs to the trade write checks (#API-2b). Neither is set by the route handler today, so the defaults apply:
 * no day range (the write path never fetches bars) and the real clock.
 */
export interface AgentDispatchOptions {
  /** The cached bars' day range for a trade, when the caller has them. Null or absent: no `price_out_of_range` check. */
  dayPriceRange?: (trade: TradeRecord) => { low: number; high: number } | null;
  /** The clock for the future-time refusal. Defaults to Date.now(). */
  nowMs?: number;
  /** Version supplied by If-Match or expected_updated_at. Checked before writes when present. */
  expectedUpdatedAt?: string;
  /** W14 (RM-P8): the agent audit log lookup that backs verified_procedure memory confirmations. Absent: procedures cannot verify. */
  successfulOperation?: SuccessfulOperationLookup;
  /** Optional candle loader for `?include=excursions` on single-trade reads. Defaults to `defaultCandleLoader()`. */
  candleLoader?: CandleLoader;
}

export interface AgentWho {
  userId: string;
  tokenId: string;
  scopes: string[];
}

/** What the route handler sends, and what the audit log records. Never contains a token or hash. */
export interface AgentDispatch {
  status: number;
  body: unknown;
  recordType?: string;
  recordId?: string;
  outcome: string;
  decisionCode?: string;
  decisionVersion?: string;
}

/** Only trades and accounts have a derived block. Other collections ignore `include=derived`. */
const isDerivable = (type: CollectionKey): type is "trades" | "accounts" => type === "trades" || type === "accounts";

function failure(error: PersistError, recordType: string, recordId: string | undefined): AgentDispatch {
  const { status, body } = agentError(error.code, error.message);
  return { status, body, recordType, recordId, outcome: error.code };
}

function settle<T>(
  result: PersistResult<T>,
  recordType: string,
  recordId: string | undefined,
  shape: (value: T) => unknown,
  status = 200,
): AgentDispatch {
  if (!result.ok) return failure(result.error, recordType, recordId);
  const { body } = agentOk(shape(result.value), status);
  return { status, body, recordType, recordId, outcome: "ok" };
}

/** The owner's playbooks, accounts and prefs, in the shape the write checks read. Playbooks fall back to the seeds, as the vocabulary does. */
async function writeVocabulary(commands: JournalCommands): Promise<PersistResult<Omit<WriteCheckContext, "isCreate" | "writtenFields" | "dayPriceRange" | "nowMs">>> {
  const playbooks = await commands.list("playbooks", { includeArchived: true, includeSamples: false });
  if (!playbooks.ok) return playbooks;
  const accounts = await commands.list("accounts", { includeArchived: true, includeSamples: false });
  if (!accounts.ok) return accounts;
  const stored = await commands.readSingleton("prefs");
  if (!stored.ok) return stored;
  const prefs = stored.value?.record ?? null;
  const tags = await commands.readSingleton("tag_registry");
  const tagRegistry = tags.ok && tags.value ? sanitizeTagRegistry(tags.value.record) : DEFAULT_TAG_REGISTRY;
  const seeds = playbooks.value.length > 0 ? playbooks.value : PLAYBOOK_SEEDS;
  return {
    ok: true,
    value: {
      playbooks: seeds.map((playbook) => ({ id: playbook.id, name: playbook.name, archived: playbook.archived === true })),
      accounts: accounts.value.map((account) => ({
        id: account.id,
        name: account.name,
        r_size_cents: isValidRSizeCents(account.r_size_cents) ? account.r_size_cents as number : null,
        archived: account.archived === true,
        environment: accountEnvironment(account),
      })),
      setupTags: [...SETUP_TAGS],
      executionTags: [...EXECUTION_TAGS],
      tagRegistry,
      defaultRSizeCents: resolveRSize({ account_id: null }, [], prefs).cents,
    },
  };
}

/**
 * The write checks for one trade body (#API-2b). `current` is the stored trade on an update, null on a create. The
 * candidate is the record as it would be stored. When it cannot be built, the checks are skipped and the command layer
 * refuses the write on its own rules.
 */
async function checkTradeBody(
  body: Record<string, unknown>,
  current: TradeRecord | null,
  commands: JournalCommands,
  options: AgentDispatchOptions,
): Promise<PersistResult<TradeWriteCheckResult | null>> {
  let candidate: TradeRecord;
  try {
    candidate = normalizeTrade({ ...(current ?? {}), ...body } as Parameters<typeof normalizeTrade>[0]);
  } catch {
    return { ok: true, value: null };
  }
  const vocabulary = await writeVocabulary(commands);
  if (!vocabulary.ok) return vocabulary;
  const result = checkTradeWrite(candidate, body, {
    ...vocabulary.value,
    dayPriceRange: options.dayPriceRange?.(candidate) ?? null,
    nowMs: options.nowMs,
    isCreate: current === null,
    writtenFields: new Set(Object.keys(body)),
  });
  return { ok: true, value: result };
}

/** HR-14: the refusal dispatch for an invalid explicit pass link (the checks live in practice-links.ts). */
async function practiceLinkFailure(
  commands: JournalCommands,
  recordType: "trades" | "daily_reviews",
  recordId: string | undefined,
  link: { passId: string; accountId: string | null; date: string; isTrade: boolean },
): Promise<AgentDispatch | null> {
  const problem = await practiceLinkProblem(commands, link);
  return problem ? invalidBody(recordType, recordId, problem) : null;
}

/** A saved trade, with the write-time warnings beside it. Warnings are always present, possibly empty. */
function settleTrade<T>(result: PersistResult<T>, recordId: string | undefined, warnings: AgentWriteWarning[], status: number): AgentDispatch {
  if (!result.ok) return failure(result.error, "trades", recordId);
  return { status, body: { ok: true, data: withUntrustedTextMeta("trades", result.value), warnings }, recordType: "trades", recordId, outcome: "ok" };
}

function invalidBody(recordType: string, recordId: string | undefined, message: string): AgentDispatch {
  const { status, body } = agentFail(statusFor("invalid"), "invalid", message);
  return { status, body, recordType, recordId, outcome: "invalid" };
}

function stampAgentWrite(body: Record<string, unknown>, who: AgentWho): Record<string, unknown>;
function stampAgentWrite(body: unknown, who: AgentWho): unknown;
function stampAgentWrite(body: unknown, who: AgentWho): unknown {
  if (!isPlainObject(body)) return body;
  const noteFields = AGENT_NOTE_FIELDS.filter((field) => Object.prototype.hasOwnProperty.call(body, field));
  if (noteFields.length === 0) return body;
  return { ...body, agent_provenance: agentWriteProvenance(who.tokenId), agent_provenance_fields: noteFields };
}

/** What a derived block is computed from: the owner's accounts and prefs, plus trades and checks for accounts. */
interface DeriveContext {
  accounts: TradingAccount[];
  prefs: Prefs | null;
  trades: TradeRecord[];
  checks: BalanceCheck[];
}

async function deriveContext(type: "trades" | "accounts", commands: JournalCommands): Promise<PersistResult<DeriveContext>> {
  const accounts = await commands.list("accounts", { includeArchived: true, includeSamples: true });
  if (!accounts.ok) return accounts;
  const stored = await commands.readSingleton("prefs");
  if (!stored.ok) return stored;
  const context: DeriveContext = { accounts: accounts.value, prefs: stored.value?.record ?? null, trades: [], checks: [] };
  if (type === "accounts") {
    const trades = await commands.list("trades", { includeArchived: false, includeSamples: false });
    if (!trades.ok) return trades;
    const checks = await commands.list("balance_checks", { includeArchived: false, includeSamples: false });
    if (!checks.ok) return checks;
    context.trades = trades.value;
    context.checks = checks.value;
  }
  return { ok: true, value: context };
}

function tradeDerived(trade: TradeRecord, context: DeriveContext): TradeDerived {
  const resolved = resolveRSize(trade, context.accounts, context.prefs);
  return {
    pnl_cents: pnlCents(trade),
    result_r: resultR(trade, resolved),
    risk_cents: riskCents(trade),
    risk_r: riskR(trade, resolved),
    r_size_cents: resolved.cents,
    r_size_source: resolved.source,
    stated_risk_r: trade.stated_risk_r ?? null,
    hold_seconds: isOpen(trade) ? null : holdSeconds(trade),
    session_date: sessionDate(trade.entry_time),
  };
}

function accountDerived(account: TradingAccount, context: DeriveContext): AccountDerived {
  const summary = accountSummary(account, context.trades, context.checks, new Date().toISOString());
  return {
    balance_cents: summary.balance_cents,
    realized_cents: summary.realized_cents,
    adjustments_cents: summary.adjustments_cents,
    drawdown_cents: summary.drawdown_cents,
    closed_trades: summary.closedTrades,
    open_trades: summary.openTrades,
    from_journal_gross: true,
  };
}

function deriveOne(type: "trades" | "accounts", record: unknown, context: DeriveContext): TradeDerived | AccountDerived {
  return type === "trades" ? tradeDerived(record as TradeRecord, context) : accountDerived(record as TradingAccount, context);
}

export async function dispatchAgentRoute(
  route: AgentRoute,
  commands: JournalCommands,
  who: AgentWho,
  options: AgentDispatchOptions = {},
): Promise<AgentDispatch> {
  switch (route.kind) {
    case "me": {
      const { body } = agentOk({ user_id: who.userId, token: { id: who.tokenId, scopes: who.scopes } });
      return { status: 200, body, outcome: "ok" };
    }

    case "vocabulary":
      return settle(await buildVocabulary(commands), "vocabulary", undefined, (vocabulary) => vocabulary);

    case "list": {
      const { filters, includeDerived, filterError, ...query } = route.query;
      if (filterError) return invalidBody(route.type, undefined, filterError);
      // One row past the page, so the answer can say whether more matching rows remain.
      // `complete: false` with a `next_offset` is an incomplete read; an empty page with
      // `complete: true` is a genuinely empty scope. The two must never look alike.
      const limit = query.limit ?? 100;
      const offset = Math.max(0, Math.floor(query.offset ?? 0));
      const probe = { ...query, limit: limit + 1, offset };
      const listed = filters
        ? await commands.listFiltered(route.type, probe, filters)
        : await commands.list(route.type, probe);
      if (!listed.ok) return failure(listed.error, route.type, undefined);
      const hasMore = listed.value.length > limit;
      const pageRows = hasMore ? listed.value.slice(0, limit) : listed.value;
      const page = {
        offset, limit, returned: pageRows.length,
        has_more: hasMore, next_offset: hasMore ? offset + limit : null, complete: !hasMore,
        order: "created_at,id",
      };
      const settlePage = (records: unknown) => ({
        status: 200,
        body: { ok: true, data: withUntrustedTextMeta(route.type, records), page },
        recordType: route.type, recordId: undefined, outcome: "ok",
      });
      if (!includeDerived || !isDerivable(route.type)) return settlePage(pageRows);
      const context = await deriveContext(route.type, commands);
      if (!context.ok) return failure(context.error, route.type, undefined);
      const rows = (pageRows as unknown[]).map((row) => ({ ...(row as object), derived: deriveOne(route.type as "trades" | "accounts", row, context.value) }));
      return settlePage(rows);
    }

    case "tv_position_lifecycles": {
      const listed = await commands.list("tv_position_events", { includeSamples: true, includeArchived: true, limit: 500 });
      if (!listed.ok) return failure(listed.error, "tv_position_events", undefined);
      const { body } = agentOk({ lifecycles: reduceTvPositionEvents(listed.value), events_considered: listed.value.length });
      return { status: 200, body, recordType: "tv_position_events", outcome: "ok" };
    }

    case "create": {
      const id = isPlainObject(route.body) && typeof route.body.id === "string" ? route.body.id : undefined;
      const writeBody = stampAgentWrite(route.body, who);
      if (route.type === "daily_reviews" && isPlainObject(writeBody)) {
        const passId = typeof writeBody.practice_session_id === "string" ? writeBody.practice_session_id.trim() : "";
        if (passId) {
          const linkFailure = await practiceLinkFailure(commands, "daily_reviews", id, {
            passId,
            accountId: typeof writeBody.account_id === "string" ? writeBody.account_id : null,
            date: typeof writeBody.session_date === "string" ? writeBody.session_date : "",
            isTrade: false,
          });
          if (linkFailure) return linkFailure;
        }
        const createdReview = await commands.create("daily_reviews", writeBody);
        if (createdReview.ok && passId) {
          await syncPassLinks(commands, { reviewId: createdReview.value.record.id, fromPassId: null, toPassId: passId });
        }
        const result = settle(createdReview, route.type, id, (stored) => withUntrustedTextMeta(route.type, stored), 201);
        return result.status >= 200 && result.status < 300 ? { ...result, ...writeDecision("create") } : result;
      }
      if (isLearningLoopType(route.type)) {
        const prepared = await prepareLearningCreate(route.type, writeBody, who, commands, undefined, options.successfulOperation);
        if (!prepared.ok) return invalidBody(route.type, id, prepared.message);
        return { ...settle(await commands.create(route.type, prepared.body), route.type, id, (stored) => withUntrustedTextMeta(route.type, stored), 201), ...writeDecision("create") };
      }
      if (route.type !== "trades" || !isPlainObject(writeBody)) {
        const result = settle(await commands.create(route.type, writeBody), route.type, id, (stored) => withUntrustedTextMeta(route.type, stored), 201);
        return result.status >= 200 && result.status < 300 ? { ...result, ...writeDecision("create") } : result;
      }
      // W10: the server stamps who created the trade (never the caller), so the app can tell "new from your agent"
      // apart from an edited note.
      const linked = await linkPracticePass({ ...writeBody, created_by: tradeOrigin(who.tokenId), recorded_at: new Date().toISOString() }, commands);
      const createBody = linked.body;
      const explicitPassId = typeof writeBody.practice_session_id === "string" ? writeBody.practice_session_id.trim() : "";
      if (explicitPassId) {
        const entryMs = typeof createBody.entry_time === "string" ? Date.parse(createBody.entry_time) : Number.NaN;
        const linkFailure = await practiceLinkFailure(commands, "trades", id, {
          passId: explicitPassId,
          accountId: typeof createBody.account_id === "string" ? createBody.account_id : null,
          date: Number.isFinite(entryMs) ? sessionDate(entryMs) : "",
          isTrade: true,
        });
        if (linkFailure) return linkFailure;
      }
      const checked = await checkTradeBody(createBody, null, commands, options);
      if (!checked.ok) return failure(checked.error, "trades", id);
      if (checked.value && !checked.value.ok) return invalidBody("trades", id, checked.value.message);
      const warnings = [...(checked.value?.warnings ?? []), ...linked.warnings];
      const createdTrade = await commands.create("trades", createBody);
      if (createdTrade.ok) {
        await syncPassLinks(commands, { tradeId: createdTrade.value.record.id, fromPassId: null, toPassId: createdTrade.value.record.practice_session_id ?? null });
      }
      return { ...settleTrade(createdTrade, id, warnings, 201), ...writeDecision("create") };
    }

    case "read": {
      const stored = await commands.read(route.type, route.id);
      if (!stored.ok) return failure(stored.error, route.type, route.id);
      const extra: Record<string, unknown> = {};
      if (route.includeDerived && isDerivable(route.type)) {
        const context = await deriveContext(route.type, commands);
        if (!context.ok) return failure(context.error, route.type, route.id);
        extra.derived = deriveOne(route.type, stored.value.record, context.value);
      }
      if (route.includeExcursions && route.type === "trades") {
        extra.excursions = await computeTradeExcursions(stored.value.record as TradeRecord, commands, who.tokenId, { loader: options.candleLoader, nowMs: options.nowMs });
      }
      const out = Object.keys(extra).length > 0 ? { ...stored.value, ...extra } : stored.value;
      return settle({ ok: true, value: out }, route.type, route.id, (value) => withUntrustedTextMeta(route.type, value));
    }

    case "update": {
      if (!isPlainObject(route.body)) return invalidBody(route.type, route.id, "Body must be a JSON object of fields to change.");
      const versionFailure = await versionMatches(commands, route, options.expectedUpdatedAt, failure);
      if (versionFailure) return versionFailure;
      // The create stamp is the server's: an update can neither set nor clear it.
      const patch = { ...route.body };
      if (route.type === "trades") { delete patch.created_by; delete patch.recorded_at; }
      if (isLearningLoopType(route.type)) {
        const prepared = await prepareLearningUpdate(route.type, route.id, patch, who, commands, undefined, options.successfulOperation);
        if (!prepared.ok) return invalidBody(route.type, route.id, prepared.message);
        return { ...settle(await commands.update(route.type, route.id, prepared.body, { expectedUpdatedAt: options.expectedUpdatedAt }), route.type, route.id, (stored) => withUntrustedTextMeta(route.type, stored)), ...writeDecision("update") };
      }
      const writeBody = stampAgentWrite(patch, who);
      if (route.type === "daily_reviews") {
        const current = await commands.read("daily_reviews", route.id);
        if (!current.ok) return failure(current.error, "daily_reviews", route.id);
        const before = current.value.record;
        const touchesLink = "practice_session_id" in writeBody || "account_id" in writeBody || "session_date" in writeBody;
        const passId = "practice_session_id" in writeBody
          ? (typeof writeBody.practice_session_id === "string" ? writeBody.practice_session_id.trim() : "")
          : before.practice_session_id ?? "";
        if (touchesLink && passId) {
          const linkFailure = await practiceLinkFailure(commands, "daily_reviews", route.id, {
            passId,
            accountId: typeof writeBody.account_id === "string" ? writeBody.account_id : before.account_id ?? null,
            date: typeof writeBody.session_date === "string" ? writeBody.session_date : before.session_date,
            isTrade: false,
          });
          if (linkFailure) return linkFailure;
        }
        const updatedReview = await commands.update("daily_reviews", route.id, writeBody, { expectedUpdatedAt: options.expectedUpdatedAt });
        if (updatedReview.ok) {
          await syncPassLinks(commands, { reviewId: route.id, fromPassId: before.practice_session_id ?? null, toPassId: updatedReview.value.record.practice_session_id ?? null });
        }
        return { ...settle(updatedReview, route.type, route.id, (stored) => withUntrustedTextMeta(route.type, stored)), ...writeDecision("update") };
      }
      if (route.type !== "trades") return { ...settle(await commands.update(route.type, route.id, writeBody, { expectedUpdatedAt: options.expectedUpdatedAt }), route.type, route.id, (stored) => withUntrustedTextMeta(route.type, stored)), ...writeDecision("update") };
      const current = await commands.read("trades", route.id);
      if (!current.ok) return failure(current.error, "trades", route.id);
      const before = current.value.record;
      const touchesLink = "practice_session_id" in writeBody || "account_id" in writeBody || "entry_time" in writeBody;
      if (touchesLink) {
        const passId = "practice_session_id" in writeBody
          ? (typeof writeBody.practice_session_id === "string" ? writeBody.practice_session_id.trim() : "")
          : before.practice_session_id ?? "";
        if (passId) {
          const entryMs = Date.parse(typeof writeBody.entry_time === "string" ? writeBody.entry_time : before.entry_time);
          const linkFailure = await practiceLinkFailure(commands, "trades", route.id, {
            passId,
            accountId: typeof writeBody.account_id === "string" ? writeBody.account_id : before.account_id ?? null,
            date: Number.isFinite(entryMs) ? sessionDate(entryMs) : "",
            isTrade: true,
          });
          if (linkFailure) return linkFailure;
        }
      }
      const checked = await checkTradeBody(writeBody, current.value.record, commands, options);
      if (!checked.ok) return failure(checked.error, "trades", route.id);
      if (checked.value && !checked.value.ok) return invalidBody("trades", route.id, checked.value.message);
      const updatedTrade = await commands.update("trades", route.id, writeBody, { expectedUpdatedAt: options.expectedUpdatedAt });
      if (updatedTrade.ok) {
        await syncPassLinks(commands, { tradeId: route.id, fromPassId: before.practice_session_id ?? null, toPassId: updatedTrade.value.record.practice_session_id ?? null });
      }
      return { ...settleTrade(updatedTrade, route.id, checked.value?.warnings ?? [], 200), ...writeDecision("update") };
    }

    case "remove": {
      if (route.type === "trades" || route.type === "daily_reviews") {
        const current = await commands.read(route.type, route.id);
        const result = await commands.remove(route.type, route.id);
        if (result.ok && current.ok) {
          const passId = current.value.record.practice_session_id ?? null;
          if (route.type === "trades") await syncPassLinks(commands, { tradeId: route.id, fromPassId: passId, toPassId: null });
          else await syncPassLinks(commands, { reviewId: route.id, fromPassId: passId, toPassId: null });
        }
        return settle(result, route.type, route.id, () => null);
      }
      const result = await commands.remove(route.type, route.id);
      return settle(result, route.type, route.id, () => null);
    }

    case "archive": {
      const refused = isLearningLoopType(route.type) ? await checkLearningArchive(route.type, route.id, commands) : null;
      if (refused) return invalidBody(route.type, route.id, refused);
      return settle(await commands.archive(route.type, route.id), route.type, route.id, (stored) => stored);
    }

    case "readSingleton":
      return settle(await commands.readSingleton(route.key), route.key, undefined, (stored) => withUntrustedTextMeta(route.key, stored));

    case "writeSingleton":
      if (options.expectedUpdatedAt) {
        const current = await commands.readSingleton(route.key);
        if (!current.ok) return failure(current.error, route.key, undefined);
        if (!current.value || current.value.meta.updated_at !== options.expectedUpdatedAt) {
          const result = agentError("conflict", "The singleton changed since it was read. Re-read it and retry with its current version.");
          return { status: result.status, body: result.body, recordType: route.key, outcome: "conflict", ...writeDecision("optimistic_concurrency") };
        }
      }
      return { ...settle(await commands.writeSingleton(route.key, route.body, { expectedUpdatedAt: options.expectedUpdatedAt }), route.key, undefined, (stored) => withUntrustedTextMeta(route.key, stored)), ...writeDecision("update") };
  }
}
