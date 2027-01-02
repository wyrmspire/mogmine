// #185b: the public discovery surface for the agent API. Pure: no SDK, no React, no Next. Nothing here reads data; the
// spec describes the routes in app/api/v1 and the discovery document says where they are. The route files import this.
import { COLLECTION_KEYS, SINGLETON_KEYS } from "./http.ts";
import type { AgentErrorCode } from "./http.ts";
import { HOUSE_RULES, HOUSE_RULES_VERSION, formatHouseRulesMarkdown } from "./house-rules.ts";
import { ACCOUNT_SCOPE_QUERY, AGENT_COMPONENT_SCHEMAS } from "./openapi-schemas.ts";
import { CONVERGENCE_OPENAPI_PATHS } from "./openapi-convergence.ts";

export const AGENT_API_VERSION = "1.0.0";

/** Every error code the API can return, with its status. `satisfies` fails to compile if a code is missing or unknown. */
const ERROR_CODES = {
  not_found: 404, conflict: 409, invalid: 422, unauthenticated: 401,
  forbidden: 403, unavailable: 503, unknown: 500, rate_limited: 429,
} as const satisfies Record<AgentErrorCode, number>;

const STATUS_TEXT: Record<number, string> = {
  400: "Malformed request body or invalid query scope.",
  401: "No valid agent key, or the key was revoked.",
  403: "The key lacks the scope this request needs, or the command layer refused the change.",
  404: "No such record, or no such collection or singleton.",
  409: "The record clashes with another one (a conflict).",
  413: "The body is larger than 256 KB.",
  422: "The record failed validation. Nothing was saved.",
  429: "Too many requests from this key. Wait for Retry-After seconds.",
  500: "Something went wrong on the server.",
  503: "The agent API is off on this deployment, or storage is unavailable.",
};

const ERROR_STATUSES_READ = [401, 403, 429, 500, 503];
const ERROR_STATUSES_WRITE = [400, 401, 403, 413, 422, 429, 500, 503];

export const apiBaseUrl = (origin: string): string => `${origin.replace(/\/+$/, "")}/api/v1`;
export const specUrl = (origin: string): string => `${apiBaseUrl(origin)}/openapi.json`;
/** GET /api/v1/guide: the house rules with examples, and the workflows. Read before writing anything. */
export const guideUrl = (origin: string): string => `${apiBaseUrl(origin)}/guide`;
/** GET /api/v1/vocabulary: the names agents may use (playbooks, tags, accounts). Advertised here; built in API-2a. */
export const vocabularyUrl = (origin: string): string => `${apiBaseUrl(origin)}/vocabulary`;

/** Rule reminders repeated on record writes, so an agent meets the rules that matter where it writes (07 §2.1 item 2). */
const writeRuleReminder = (origin: string) =>
  "House rules to follow on this write: HR-1 notes are commentary only (note = 1-line Pit Stop takeaway, pre_trade_thesis = pre-entry why, management_notes = in-trade decisions, post_exit_notes = reflection/lesson); " +
  "HR-2 verify fill times against 1-minute candles; HR-3 vocabulary names only; HR-4 timed stop moves carry times (unknown move times stay empty stop_moves = untimed); " +
  "HR-5 stop and trail mean the working stop triggered (the fill may slip); HR-6 $300 (30000 cents) is the standard R unit and whole-micro ceiling rounding is expected; " +
  "HR-7 keep stated_risk_r as the trader said it; HR-9 daily reviews go in daily_reviews; HR-10 never write derived values. " +
  `Read the full rules at ${guideUrl(origin)}.`;

/** Trade writes (#API-2b): refusals are 422, and the saved trade's response carries non-blocking `warnings`. */
const TRADE_WRITE_NOTE =
  " Trades: refused with 422 when playbook_id or account_id is not the owner's (the message lists the valid ones), " +
  "when a quick_tags value is not in the vocabulary, when entry_time or exit_time is more than 5 minutes in the future, " +
  "or when risk_cents differs from the computed value. Saved trades also return `warnings` (never blocking): " +
  "playbook_missing, setup_tag_missing, stated_risk_missing, notes_restate_fields (HR-1), notes_duplicate_thesis (HR-1), " +
  "notes_restate_exit_reason (HR-1), stop_moved_without_time (HR-4), exit_reason_mismatch (HR-5), stated_risk_differs (HR-7), " +
  "price_out_of_range (only when cached bars exist), practice_session_linked and practice_session_unlinked (HR-14). " +
  "See components.schemas.TradeRecord for note-field roles.";

const ERROR_ENUM = Object.keys(ERROR_CODES);
const idempotencyParam = { name: "Idempotency-Key", in: "header", required: false, description: "Send on every create: 1–128 visible ASCII characters, new for each record. Reuse it when retrying, and the first response is returned instead of a second record.", schema: { type: "string", maxLength: 128 } };
const ifMatchParam = { name: "If-Match", in: "header", required: false, description: "Send on every update: the meta.updated_at from your last read. If the stored version differs, the write is refused with 409.", schema: { type: "string" } };
const reasonHeaderParam = { name: "X-MogMine-Reason", in: "header", required: false, description: "Optional short audit reason explaining why the agent is performing this write.", schema: { type: "string", maxLength: 280 } };
const typeParam = { name: "type", in: "path", required: true, description: "The collection (journal record type). journal_entries, goals, week_reviews and memories are stamped server-side (created_by, provenance). week_reviews: one per ISO week, id `week-review-<YYYY-Www>`, fields went_well, to_improve, next_focus, notes, goal_id, refs; no week goal needed. memories: agents may write status \"confirmed\" only for kind procedure (basis verified_procedure: every evidence ref must resolve, and at least one must name a record of a successful agent operation in the audit log) or an observation whose evidence refs all resolve (basis deterministic); any other confirmed request is stored as \"candidate\". Responses carry confirmation_basis. Never edit a trader-confirmed memory: submit a new candidate with supersedes_id.", schema: { type: "string", enum: [...COLLECTION_KEYS] } };
const keyParam = { name: "key", in: "path", required: true, description: "The singleton document.", schema: { type: "string", enum: [...SINGLETON_KEYS] } };
const idParam = { name: "id", in: "path", required: true, description: "The record id, URL-encoded (ids may contain `:`).", schema: { type: "string" } };

/** `?include=derived` on trades and accounts. The block is computed on read and never stored (docs/07 §3.5). */
const includeParam = {
  name: "include",
  in: "query",
  required: false,
  schema: { type: "string", enum: ["derived"] },
  description:
    "`derived` adds a `derived` block, computed on read and never stored. On trades: pnl_cents, result_r (gross P&L ÷ R size), " +
    "risk_cents, risk_r, r_size_cents, r_size_source, stated_risk_r, hold_seconds (null while open), session_date. On accounts: " +
    "balance_cents, realized_cents, adjustments_cents, drawdown_cents, closed_trades, open_trades, from_journal_gross. " +
    "Other collections ignore it.",
};

/** `?include=derived[,excursions]` on single-record reads. Excursions are computed on read. */
const recordIncludeParam = {
  name: "include",
  in: "query",
  required: false,
  schema: { type: "string", enum: ["derived", "excursions", "derived,excursions"] },
  description:
    "`derived` adds the computed `derived` block. `excursions` applies to single trade reads (`trades`) and adds an `excursions` object computed on read from candles, " +
    "clamped to a linked Practice pass cursor. A computed `excursions` object carries mae_price, mfe_price, mae_points, mfe_points, coverage, basis, timeframe, source (the provider " +
    "that actually supplied the bars), measured_through (the close of the last bar used), bars_used, bars_expected, and replay_cursor when a Practice pass cursor bounded the measurement. " +
    "`basis` names the seeding that produced the excursion values: `entry` (seeded from the recorded entry price only — always the case on this read) or `all_fills` (seeded from every " +
    "fill price, the bar-check definition carried by `ObservedTrade.excursions`); the same bars can yield different MAE/MFE under each, so a consumer can always tell which definition a number came from. " +
    "When candles are unavailable, `excursions` is a `{ status: \"unavailable\", reason }` status object and the trade read still succeeds. " +
    "The comma-separated `derived,excursions` value requests both; excursions are never stored.",
};

const listParams = [
  { name: "includeSamples", in: "query", required: false, schema: { type: "boolean" }, description: "Include sample (fixture) rows. Default false." },
  { name: "includeArchived", in: "query", required: false, schema: { type: "boolean" }, description: "Include archived rows. Default false." },
  { name: "parentId", in: "query", required: false, schema: { type: "string" }, description: "Only children of this parent record." },
  { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 500, default: 100 }, description: "Rows to return (1 to 500)." },
  includeParam,
  { name: "session_date", in: "query", required: false, schema: { type: "string", format: "date" }, description: "Trades: the trading day of the entry (18:00 ET rollover). Plans: the plan's session date. YYYY-MM-DD; malformed is 422." },
  { name: "from", in: "query", required: false, schema: { type: "string", format: "date-time" }, description: "Trades only: entry time at or after this instant. ISO-8601 with a zone (for example 2026-11-23T14:00:00Z); malformed is 422." },
  { name: "to", in: "query", required: false, schema: { type: "string", format: "date-time" }, description: "Trades only: entry time at or before this instant. ISO-8601 with a zone; malformed is 422." },
  { name: "offset", in: "query", required: false, schema: { type: "integer", minimum: 0, default: 0 }, description: "Rows of the filtered list to skip, in created_at,id order. The response page block reports has_more, next_offset and complete; complete=false is an incomplete read, never an empty scope." },
  { name: "account_id", in: "query", required: false, schema: { type: "string" }, description: "Trades and journal_entries: records on this account." },
  { name: "workspace", in: "query", required: false, schema: { type: "string", enum: ["trading", "practice", "lab"] }, description: "Journal entries only: the workspace the entry was written in." },
  { name: "practice_session_id", in: "query", required: false, schema: { type: "string" }, description: "Journal entries and trades: only records belonging to this practice pass. Applied before limit, so an old unfinished decision in a small pass is recoverable without its id." },
  { name: "playbook_id", in: "query", required: false, schema: { type: "string" }, description: "Trades only: trades filed under this playbook." },
];

/** Filters are applied after the read, so `limit` counts matching rows. A filter a collection does not support is 422. */
const FILTER_NOTE = " Filters: `session_date`, `from`, `to`, `account_id`, `playbook_id`, `practice_session_id` (trades); `session_date` (plans); `workspace`, `account_id`, `practice_session_id` (journal_entries, applied before limit). List responses carry a page block (offset, limit, returned, has_more, next_offset, complete).";

function errorResponses(statuses: number[], schemaRef = "#/components/schemas/Error"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const status of statuses) {
    out[String(status)] = { description: STATUS_TEXT[status], content: { "application/json": { schema: { $ref: schemaRef } } } };
  }
  return out;
}

const refSchema = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const schemaBody = (description: string, schema: Record<string, unknown>) => ({ required: true, description, content: { "application/json": { schema } } });

interface OpInput {
  operationId: string;
  summary: string;
  scope: "read" | "write";
  description?: string;
  success: { status: 200 | 201; description: string; schemaRef?: string };
  errors: number[];
  errorSchemaRef?: string;
  parameters?: unknown[];
  requestBody?: unknown;
  security?: unknown[];
}

function operation(input: OpInput): Record<string, unknown> {
  return {
    operationId: input.operationId,
    summary: input.summary,
    ...(input.description ? { description: input.description } : {}),
    "x-mogmine-scope": input.scope,
    ...(input.security ? { security: input.security } : {}),
    responses: {
      [String(input.success.status)]: {
        description: input.success.description,
        content: { "application/json": { schema: { $ref: input.success.schemaRef ?? "#/components/schemas/Ok" } } },
      },
      ...errorResponses(input.errors, input.errorSchemaRef),
    },
    ...(input.parameters ? { parameters: input.parameters } : {}),
    ...(input.requestBody ? { requestBody: input.requestBody } : {}),
  };
}

export function buildOpenApiSpec(origin: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "MogMine Agent API",
      version: AGENT_API_VERSION,
      description:
        "Each request acts as the owner of the agent key. A key has read scope, write scope, or both: GET needs read, " +
        "every other method needs write. Records are the journal types listed in the `type` parameter. Record ids are " +
        "strings the client generates. Never send derived fields (such as PnL, R or ticks): the server computes them." +
        formatHouseRulesMarkdown(),
    },
    "x-mogmine-house-rules": {
      version: HOUSE_RULES_VERSION,
      guide_url: guideUrl(origin),
      rules: HOUSE_RULES.map(({ id, title, summary }) => ({ id, title, summary })),
    },
    servers: [{ url: apiBaseUrl(origin) }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Agent key mmk_… from MogMine → Agent keys",
        },
        tradingViewWebhookAuth: {
          type: "http",
          scheme: "bearer",
          description: "TradingView webhook secret (TRADINGVIEW_WEBHOOK_SECRET) sent as Bearer token or ?secret= query parameter.",
        },
      },
      schemas: {
        Ok: {
          type: "object", required: ["ok", "data"],
          properties: {
            ok: { const: true },
            data: { description: "The record, list or document (see the operation)." },
            warnings: {
              type: "array", description: "Trade writes only. Non-blocking warnings about the saved trade; empty when there are none.",
              items: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" } } },
            },
          },
        },
        Error: {
          type: "object", required: ["ok", "error"],
          properties: {
            ok: { const: false },
            error: {
              type: "object", required: ["code", "message"],
              properties: { code: { type: "string", enum: ERROR_ENUM }, message: { type: "string", description: "Plain-language message, safe to show." } },
            },
          },
        },
        ...AGENT_COMPONENT_SCHEMAS,
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      ...CONVERGENCE_OPENAPI_PATHS,
      "/me": {
        get: operation({
          operationId: "getMe", summary: "The owner and scopes behind this key", scope: "read",
          success: { status: 200, description: "The owner id and the key's scopes." }, errors: ERROR_STATUSES_READ,
        }),
      },
      "/guide": {
        get: operation({
          operationId: "getGuide", summary: "The house rules and workflows (read before writing)", scope: "read",
          success: { status: 200, description: "The house rules with examples, the workflows and the vocabulary URL." },
          errors: ERROR_STATUSES_READ,
        }),
      },
      "/records/{type}": {
        parameters: [typeParam],
        get: operation({
          operationId: "listRecords", summary: "List records in a collection", scope: "read",
          description: "Records in created_at,id order (oldest first). With `?include=derived` each row gains `derived`." + FILTER_NOTE,
          success: { status: 200, description: "An array of records (each with `derived` when asked)." },
          errors: [...ERROR_STATUSES_READ, 404, 422],
          parameters: listParams,
        }),
        post: operation({
          operationId: "createRecord", summary: "Create a record", scope: "write", description: writeRuleReminder(origin) + TRADE_WRITE_NOTE,
          success: { status: 201, description: "The stored record. Trades add `warnings` (possibly empty)." }, errors: [...ERROR_STATUSES_WRITE, 404, 409],
          requestBody: schemaBody("The full record, with a client-generated `id`. Derived fields are refused.", {
            oneOf: [
              refSchema("CreateTradeInput"),
              refSchema("AccountInput"),
              refSchema("DailyReviewInput"),
              refSchema("PlanInput"),
              refSchema("PlaybookInput"),
              refSchema("CollectionRecordInput"),
            ],
          }),
          parameters: [idempotencyParam, reasonHeaderParam],
        }),
      },
      "/records/{type}/{id}": {
        parameters: [typeParam, idParam],
        get: operation({
          operationId: "getRecord", summary: "Read one record", scope: "read",
          success: { status: 200, description: "The record, or `{ record, meta, derived?, excursions? }`; the response may include `derived` and `excursions` when requested with `?include=derived`, `?include=excursions`, or `?include=derived,excursions`." },
          errors: [...ERROR_STATUSES_READ, 404],
          parameters: [recordIncludeParam],
        }),
        patch: operation({
          operationId: "updateRecord", summary: "Change some fields of a record", scope: "write", description: writeRuleReminder(origin) + TRADE_WRITE_NOTE,
          success: { status: 200, description: "The stored record. Trades add `warnings` (possibly empty)." }, errors: [...ERROR_STATUSES_WRITE, 404, 409],
          requestBody: schemaBody("The fields to change. Other fields keep their values.", {
            oneOf: [refSchema("PatchTradeInput"), refSchema("CollectionPatchInput")],
          }),
          parameters: [ifMatchParam, reasonHeaderParam],
        }),
        delete: operation({
          operationId: "deleteRecord", summary: "Delete one record", scope: "write",
          success: { status: 200, description: "`null` once the record is removed." }, errors: [...ERROR_STATUSES_WRITE, 404],
          parameters: [reasonHeaderParam],
        }),
      },
      "/vocabulary": {
        get: operation({
          operationId: "getVocabulary",
          summary: "The names to use: playbooks, setup and execution tags, accounts with R sizes, symbols, exit reasons, plan presets, time rules",
          description:
            "Read this before naming a playbook or a tag. Playbooks are the owner's live list (active first; archived are flagged). " +
            "Setup tags are not playbooks. Accounts are active only, each with its resolved r_size_cents and r_size_source.",
          scope: "read",
          success: { status: 200, description: "The vocabulary, with house_rules_version." },
          errors: ERROR_STATUSES_READ,
        }),
      },
      "/candles": {
        get: operation({
          operationId: "getCandles",
          summary: "Cleaned 1m, 5m or 15m bars for a window, with Central Time labels and coverage",
          description:
            "symbol MES, MNQ or another supported contract (MES reads MES=F, never ES=F). from and to are ISO times with a zone, " +
            "from before to. The window is at most 26 hours for 1m and 7 days for 5m and 15m (422 otherwise). Each bar has time (UTC ms), " +
            "iso, ct (Central Time, e.g. \"14:13\"), open, high, low, close, volume. Bars with null or NaN prices, a range that does not hold " +
            "open and close, or a time outside the window are dropped. A future window is 200 with no bars and reason \"future\"; a window " +
            "with no regular trading time (a weekend) is 200 with no bars and reason \"closed\". coverage: expected bars, present bars, and gaps " +
            "(runs of missing expected bars). Upstream Yahoo calls are capped at 15 a minute per key (429 when exceeded); cache hits are free. " +
            "Nothing is stored.",
          scope: "read",
          parameters: [
            { name: "symbol", in: "query", required: true, schema: { type: "string", example: "MES" } },
            { name: "from", in: "query", required: true, schema: { type: "string", format: "date-time" } },
            { name: "to", in: "query", required: true, schema: { type: "string", format: "date-time" } },
            { name: "timeframe", in: "query", schema: { type: "string", enum: ["1m", "5m", "15m"], default: "1m" } },
          ],
          success: { status: 200, description: "The bars, ticker, provider, coverage and reason (when set)." },
          errors: [...ERROR_STATUSES_READ, 422],
        }),
      },
      "/strategy-lab/skills": {
        get: operation({
          operationId: "getStrategyLabSkills", summary: "List the Strategy Lab skills: id, version, kind, params, outputs, needs", scope: "read",
          success: { status: 200, description: "skills: the registry metadata (no bars are read)." }, errors: ERROR_STATUSES_READ,
        }),
      },
      "/strategy-lab/context": {
        post: operation({
          operationId: "postStrategyLabContext", summary: "Context Card for one MES mark, every value computed by the server (read scope)", scope: "read",
          description: "Body: { symbol: \"MES\", time (ISO-8601 with zone, floored to the minute, not in the future), price (multiple of 0.25), side: long|short, account_id? }. R is the account's fixed R size. Facts after the mark are in after-mark rows only.",
          requestBody: schemaBody("{ symbol, time, price, side, account_id? }", refSchema("StrategyLabContextInput")),
          success: { status: 200, description: "state, card (header, basis, groups of rows, missing) and provenance." },
          errors: [...ERROR_STATUSES_READ, 422],
        }),
      },
      "/levels": {
        get: operation({
          operationId: "getLevels",
          summary: "Session levels, planned levels and Session VWAP as they stood at as_of (point-in-time, nothing stored)",
          description:
            "symbol MES or MNQ (MES reads MES=F). session_date is the trading day (YYYY-MM-DD). as_of is an ISO time with a zone, not in " +
            "the future; it defaults to now. Only 1m bars that had closed by as_of are used, so nothing after it can leak in. " +
            "computed: the LV-1 levels (pdh_globex/pdl_globex over the whole prior Globex session, pdh_rth/pdl_rth over its RTH hours only, " +
            "prior RTH open, 3 PM close, Globex open, ONH, ONL, week high and low, and the " +
            "ADR bands \u2014 ADR High, ADR Low and the inner bands, from the average range of the 14 completed sessions before " +
            "session_date), each with value, formed_at, known_at (when the value first became knowable; null = cannot tell) and the coverage of its window. withheld: each level that cannot be stated " +
            "yet, with a reason (gaps, no-bars, not-loaded, needs-1m, not-yet, no-settlement) and missing_bars; the ADR bands are withheld with " +
            "window \"prior 14 sessions\" when that history is incomplete, and a withheld level has no value. PDC and the floor " +
            "pivots read the prior session\u2019s settlement through trader-stated, then CME DataMine, then Yahoo 1d close as a labeled proxy; when no source can be loaded they are withheld with reason no-settlement. provenance.settlement names the producing source and lists alternatives. session_so_far: today's RTH high and low up to as_of. planned: the " +
            "owner's plan levels for the date as they stood at as_of, with plan_id, plan_name, revision_id (null when the current levels " +
            "were in force) and role (level, zone_low or zone_high). A plan archived after as_of is still listed. planned_unknown: plans " +
            "(plan_id, plan_name, reason) that were archived with no record of when, so their levels are left out of planned but may have been in force. vwap.rth: Session VWAP from 09:30 ET, strict (approximate is always " +
            "false). vwap.globex: VWAP from 18:00 ET, approximate true when small overnight gaps were tolerated (at most 3% of expected " +
            "bars, a single gap of at most 15 minutes, none after 09:30 ET). vwap.weekly: VWAP from Monday's 18:00 ET Globex open, " +
            "approximate true when any bar of the week so far is missing, with the week's coverage. A value is null with unavailable_reason not-yet or gaps. " +
            "provenance: provider, timeframe, levels_calc_version (lv-1), indicators_calc_version, as_of and session_date. " +
            "Upstream Yahoo calls share the candle limit (429 when exceeded). Nothing is stored.",
          scope: "read",
          parameters: [
            { name: "symbol", in: "query", required: true, schema: { type: "string", enum: ["MES", "MNQ"] } },
            { name: "session_date", in: "query", required: true, schema: { type: "string", format: "date", example: "2026-11-25" } },
            { name: "as_of", in: "query", schema: { type: "string", format: "date-time" } },
          ],
          success: { status: 200, description: "computed, withheld, session_so_far, planned, planned_unknown, vwap and provenance." },
          errors: [...ERROR_STATUSES_READ, 422],
        }),
      },
      "/checks/trade": {
        post: operation({
          operationId: "checkTrade",
          summary: "Check a draft (or stored) trade against the 1m bars before saving: fills, stop moves, findings, warnings and R",
          description:
            "Read scope although it is a POST: it writes nothing and has a generous pre-flight rate limit, so call it as often as needed (HR-2). " +
            "Body: a draft trade in the create shape (see TradeRecord), or { \"id\": \"…\" } for a stored trade. Each fill is matched within 5 minutes " +
            "(match: stated, shifted, outside, no-bars); a shifted fill carries matched (UTC ISO), offset_min and a message to ask the trader. " +
            "stop_moves are checked against the hold and tick grid (leave stop_moves empty when the move minute is unknown so it stays \"untimed\", HR-4). " +
            "findings come from the post-entry bar check (the entry bar is never inside the hold). warnings are the non-blocking write checks (including note hygiene). " +
            "refusal is the message a save would be refused with, or null. derived gives risk_cents, risk_r, result_r, r_size_cents (standard $300 = 30000 cents; " +
            "whole-micro ceiling rounding up by <1 micro is expected, HR-6), r_size_source and stated_risk_r. The window is the trade's 1m bars from 10 minutes before the entry to 10 minutes after the exit (or the entry, when open).",
          scope: "read",
          requestBody: schemaBody("A draft trade (the create shape), or { \"id\": \"…\" } for a stored trade.", refSchema("TradeCheckInput")),
          success: { status: 200, description: "fills, stop_moves, findings, warnings, refusal, derived and window." },
          errors: [...ERROR_STATUSES_READ, 404, 422],
        }),
      },
      "/review-queue": {
        get: operation({
          operationId: "getReviewQueue", summary: "Read the pending review queue for a journal scope", scope: "read",
          parameters: ACCOUNT_SCOPE_QUERY,
          success: { status: 200, description: "Ordered pending trades with applied scope and item provenance.", schemaRef: "#/components/schemas/ReviewQueueResponse" }, errors: [400, ...ERROR_STATUSES_READ],
        }),
      },
      "/session": {
        get: operation({
          operationId: "getSession", summary: "Read a scoped session package with trades, plans, moods, calls and review", scope: "read",
          parameters: [{ name: "date", in: "query", schema: { type: "string", format: "date" }, description: "Defaults to the PracticeSession market date when selected, otherwise the current CME session date. An explicit date must agree with the selected PracticeSession." }, ...ACCOUNT_SCOPE_QUERY],
          success: { status: 200, description: "Scoped session. Mixed reads expose separate Trading and Practice summaries and use Trading as the legacy summary.", schemaRef: "#/components/schemas/ScopedSessionResponse" }, errors: [400, ...ERROR_STATUSES_READ],
        }),
      },
      "/market/top-up": {
        post: operation({
          operationId: "topUpMarketArchive", summary: "Fetch missing 1m MES candles into the market archive for a bounded date window",
          description: "Bounded date-range request only (from/to or days); never accepts prices, OHLCV bars, or candle arrays. Requires write scope. Capped at 20 requests per minute.",
          scope: "write", parameters: [reasonHeaderParam],
          requestBody: schemaBody("Bounded date range or trailing days for MES 1m archive fill. Never send prices or bar arrays.", refSchema("MarketTopUpInput")),
          success: { status: 200, description: "Top-up summary and coverage within the requested date window." }, errors: ERROR_STATUSES_WRITE,
        }),
      },
      "/market/settlements": {
        post: operation({
          operationId: "recordMarketSettlement", summary: "Record a trader-stated MES or MNQ settlement", scope: "write",
          description: "Stores the trader's stated settlement without replacing CME or Yahoo rows. Requires write scope; price must be a positive 0.25-tick value.",
          parameters: [reasonHeaderParam], requestBody: schemaBody("{ symbol, session_date, price }", refSchema("RecordSettlementInput")),
          success: { status: 200, description: "The settlement source and value that were recorded." }, errors: ERROR_STATUSES_WRITE,
        }),
      },
      "/market/tradingview": {
        post: operation({
          operationId: "ingestTradingViewBar", summary: "Ingest one confirmed 1m MES or MNQ bar close from a TradingView alert webhook",
          description: "Forward-only webhook for confirmed 1m bar closes. Authenticated with the TradingView webhook secret (Authorization: Bearer <secret> or ?secret=<secret>, never both), not an mmk_ agent key. Max body 4 KB.",
          scope: "write", security: [{ tradingViewWebhookAuth: [] }],
          requestBody: schemaBody("Confirmed 1m bar-close alert payload from TradingView.", refSchema("TradingViewBarInput")),
          success: { status: 200, description: "Confirmed 1m bar accepted into the market archive.", schemaRef: "#/components/schemas/TradingViewAck" },
          errors: [400, 401, 413, 500, 503], errorSchemaRef: "#/components/schemas/TradingViewError",
        }),
      },
      "/market/tradingview-positions": {
        post: operation({
          operationId: "ingestTradingViewPosition", summary: "Stage one TradingView position-alert ping (entry, target or stop) from a long/short position drawing",
          description: "Live-only webhook (alerts never fire in Bar Replay). The ping lands as a staged tv_position_events observation; it never creates or modifies a trade. Authenticated with the shared TradingView webhook secret — as ?secret=<secret> on the webhook URL (the recommended setup: the alert message stays TradingView's default text), a `secret` field in a JSON body, an Authorization: Bearer header, or a `secret:` line appended to a custom message (stripped before storage) — not an mmk_ agent key. Max body 8 KB. An identical redelivery within 10 minutes returns the original event id.",
          scope: "write", security: [{ tradingViewWebhookAuth: [] }],
          requestBody: schemaBody("Position-alert message from TradingView: its default text (e.g. 'MES1!, 1m long position, price hits En at 7215. Qty: 6. PnL: 0.') or a JSON object with ticker, direction, level, price, qty, pnl and time.", refSchema("TradingViewPositionInput")),
          success: { status: 200, description: "Ping staged as a tv_position_events row (or recognised as a duplicate redelivery).", schemaRef: "#/components/schemas/TradingViewPositionAck" },
          errors: [401, 413, 422, 500, 503], errorSchemaRef: "#/components/schemas/TradingViewError",
        }),
      },
      "/market/tv-position-lifecycles": {
        get: operation({
          operationId: "getTvPositionLifecycles", summary: "The staged TV position events folded into trade lifecycles",
          description: "Reads tv_position_events (up to 500) and folds them with the pure reducer: entry opens, target/stop closes, an exit with no entry is an orphan, a restarted alert's second entry refreshes instead of duplicating, and an entry and exit inside one minute are flagged ambiguous. Lifecycles are readings, never journal trades.",
          scope: "read",
          success: { status: 200, description: "The lifecycles and how many staged events were considered." }, errors: ERROR_STATUSES_READ,
        }),
      },
      "/records/{type}/{id}/archive": {
        parameters: [typeParam, idParam],
        post: operation({
          operationId: "archiveRecord", summary: "Archive a record (accounts and playbooks only)", scope: "write",
          parameters: [reasonHeaderParam],
          success: { status: 200, description: "The archived record." }, errors: [...ERROR_STATUSES_WRITE, 404],
        }),
      },
      "/singletons/{key}": {
        parameters: [keyParam],
        get: operation({
          operationId: "getSingleton", summary: "Read a singleton document", scope: "read",
          success: { status: 200, description: "The document, or its default when none is saved." }, errors: [...ERROR_STATUSES_READ, 404],
        }),
        put: operation({
          operationId: "putSingleton", summary: "Replace a singleton document", scope: "write",
          success: { status: 200, description: "The stored document." }, errors: [...ERROR_STATUSES_WRITE, 404, 409],
          parameters: [ifMatchParam, reasonHeaderParam],
          requestBody: schemaBody("The whole document. It replaces the saved one.", {
            oneOf: [
              refSchema("SingletonPrefsInput"),
              refSchema("SingletonTagRegistryInput"),
              refSchema("SingletonMoodRegistryInput"),
            ],
          }),
        }),
      },
    },
  };
}

export function buildDiscovery(origin: string, enabled: boolean): Record<string, unknown> {
  const base = origin.replace(/\/+$/, "");
  return {
    name: "MogMine",
    version: AGENT_API_VERSION,
    enabled,
    base_url: apiBaseUrl(origin),
    openapi_url: specUrl(origin),
    auth: { type: "bearer", header: "Authorization", format: "Bearer mmk_<43 chars>" },
    house_rules_version: HOUSE_RULES_VERSION,
    guide_url: guideUrl(origin),
    vocabulary_url: vocabularyUrl(origin),
    house_rules: HOUSE_RULES.map((rule) => ({ id: rule.id, summary: rule.summary })),
    scopes: {
      read: "Read records, singletons and /me (GET requests).",
      write: "Create, change, archive and delete records, and replace singletons. Write does not include read.",
    },
    docs: `Create a key at ${base}/settings/agent`,
  };
}

/** The copy-ready block for an assistant, a Custom GPT Action or an MCP config. `token` is the plaintext key (shown once). */
export function setupBlock(origin: string, token: string): string {
  return [
    "MogMine agent API",
    `Base URL: ${apiBaseUrl(origin)}`,
    `OpenAPI spec: ${specUrl(origin)}`,
    `Before writing anything, read ${guideUrl(origin)}`,
    `Auth header: Authorization: Bearer ${token}`,
    `Agent key: ${token}`,
  ].join("\n");
}
