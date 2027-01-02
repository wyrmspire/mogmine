// Explicit OpenAPI 3.1 JSON Schemas for agent API write payloads and components (#RM-A9, #RM-A11).
// Pure data only: no React, no Next, no SDK, no server modules.
import { UNTRUSTED_TEXT_FIELDS } from "./untrusted-text.ts";

export type OpenApiSchema = Record<string, unknown>;

const TRADE_DERIVED_FIELDS = [
  "net_pnl", "r_multiple", "hold_seconds", "candles", "mae_price", "mfe_price",
  "pnl_cents", "result_r", "risk_r", "r_size_source", "session_date",
] as const;

const SYMBOLS = ["MES", "ES", "MNQ", "NQ", "MYM", "M2K", "MGC", "MCL"] as const;
const forbidFields = (fields: readonly string[]): OpenApiSchema => ({ anyOf: fields.map((field) => ({ required: [field] })) });
const untrusted = (schema: OpenApiSchema): OpenApiSchema => ({ ...schema, "x-untrusted-user-text": true });
const strictObj = (properties: Record<string, OpenApiSchema>, required?: readonly string[]): OpenApiSchema => ({
  type: "object",
  additionalProperties: false,
  ...(required ? { required: [...required] } : {}),
  properties,
});

const stopMoveItem = strictObj({ price: { type: "number" }, time: { type: "string", format: "date-time" } }, ["price", "time"]);
const partialExitItem = strictObj({
  id: { type: "string" }, seq: { type: "integer" }, time: { type: "string", format: "date-time" },
  price: { type: "number" }, qty: { type: "integer", minimum: 1 },
  reason: { type: "string" }, targetKey: { type: "string" }, orderId: { type: "string" },
}, ["time", "price", "qty"]);
const partialTargetItem = strictObj({ key: { type: "string", minLength: 1 }, price: { type: "number" }, qty: { type: "integer", minimum: 1 } }, ["key", "price", "qty"]);
const checklistItem = strictObj({ id: { type: "string" }, label: { type: "string" }, checked: { type: "boolean" } }, ["id", "label", "checked"]);

const TRADE_BASE_PROPERTIES: Record<string, OpenApiSchema> = {
  id: { type: "string", minLength: 1 },
  user_id: { type: "string" },
  account_id: { type: ["string", "null"] },
  practice_session_id: { type: ["string", "null"], description: "W10: the Practice pass this trade belongs to; needs a Practice account_id." },
  symbol: { type: "string", enum: [...SYMBOLS] },
  yahoo_ticker: { type: "string" },
  direction: { type: "string", enum: ["LONG", "SHORT"] },
  trade_style: { type: "string", enum: ["scalp", "session_90m", "investment"] },
  status: { type: "string", enum: ["open", "closed"], default: "closed" },
  entry_time: { type: "string", format: "date-time" },
  exit_time: { type: ["string", "null"], format: "date-time" },
  entry_price: { type: "number" },
  exit_price: { type: ["number", "null"] },
  exit_reason: { type: ["string", "null"], enum: ["target", "stop", "trail", "breakeven", "manual", null] },
  stop_loss_price: { type: ["number", "null"] },
  initial_stop_price: { type: ["number", "null"] },
  initial_stop_set_at: { type: ["string", "null"], format: "date-time" },
  stop_moves: {
    type: "array",
    description: "Timed stop updates [{ price, time }] inside the hold. Leave empty when unknown (HR-4).",
    items: stopMoveItem,
  },
  partial_exits: { type: "array", items: partialExitItem },
  partial_targets: { type: "array", items: partialTargetItem },
  planned_target_price: { type: ["number", "null"] },
  key_level_price: { type: ["number", "null"] },
  quantity: { type: "integer", minimum: 1, default: 1 },
  note: untrusted({ type: "string", description: "Short 1-line Pit Stop takeaway shown on cards/feed (HR-1)." }),
  pre_trade_thesis: untrusted({ type: "string", description: "Pre-entry reasoning — why this setup was worth taking (HR-1)." }),
  management_notes: untrusted({ type: "string", description: "Decisions made during the trade (HR-1)." }),
  post_exit_notes: untrusted({ type: "string", description: "Post-exit reflection/lesson (HR-1)." }),
  review_status: { type: "string", enum: ["new", "tagged", "reviewed"] },
  playbook_id: { type: ["string", "null"] },
  playbook_version: { type: ["integer", "null"], minimum: 1, description: "Immutable playbook snapshot version in force when assigned." },
  quick_tags: untrusted({ type: "array", items: { type: "string" } }),
  checklist_state: { type: "array", items: checklistItem },
  flagged: { type: "boolean", default: false },
  take_again: { type: ["string", "null"], enum: ["yes", "smaller", "pass", null] },
  take_again_at: { type: ["string", "null"], format: "date-time" },
  is_sample: { type: "boolean", default: false },
  sparkline: { type: "array", items: { type: "number" } },
  candle_source: { type: "string", enum: ["Yahoo Finance", "Demo fixture"] },
  fixture_version: { type: "integer" },
  annotations_modified: { type: "boolean" },
  r_size_cents: { type: ["integer", "null"], minimum: 100, maximum: 10_000_000 },
  stated_risk_r: { type: ["number", "null"], minimum: 0.01, maximum: 10, description: "Trader-stated target risk in R (HR-6, HR-7)." },
  risk_cents: { type: ["integer", "null"], description: "Optional; if sent, must equal computed risk_cents or the write is refused (422)." },
};

export const TradeRecordSchema: OpenApiSchema = {
  type: "object",
  description:
    "Journal trade shape for /records/trades and /checks/trade. Commentary-only note fields (HR-1): never restate prices, " +
    "stop distance, contract count, dollar risk, R, or exit_reason. Standard R unit is $300 (r_size_cents = 30000); " +
    "whole-micro ceiling rounding up by less than 1 micro over target is expected (HR-6).",
  properties: TRADE_BASE_PROPERTIES,
  "x-untrusted-user-text-fields": [...UNTRUSTED_TEXT_FIELDS.trades],
};

export const CreateTradeInputSchema: OpenApiSchema = {
  ...strictObj(TRADE_BASE_PROPERTIES, ["id", "symbol", "direction", "entry_time", "entry_price"]),
  description: "Create payload for POST /records/trades. Closed trades (default status) also require exit_time and exit_price. Derived fields are forbidden.",
  not: forbidFields(TRADE_DERIVED_FIELDS),
};

export const PatchTradeInputSchema: OpenApiSchema = {
  ...strictObj({
    ...TRADE_BASE_PROPERTIES,
    expected_updated_at: {
      type: "string",
      format: "date-time",
      description: "Optimistic concurrency version from meta.updated_at (supplement or alternative to If-Match header).",
    },
  }),
  description: "Partial update payload for PATCH /records/trades/{id}. Derived fields are forbidden.",
  not: forbidFields(TRADE_DERIVED_FIELDS),
};

export const AccountInputSchema: OpenApiSchema = {
  ...strictObj({
    id: { type: "string", minLength: 1 },
    user_id: { type: "string" },
    name: untrusted({ type: "string", minLength: 1, example: "Pretend Replay" }),
    mode: { type: "string", enum: ["eval", "live", "sim", "replay"], default: "eval" },
    starting_balance_cents: { type: "integer", example: 5000000 },
    r_size_cents: { type: ["integer", "null"], minimum: 100, maximum: 10_000_000, example: 30000 },
    archived: { type: "boolean", default: false },
    created_at: { type: "string", format: "date-time" },
    rules: strictObj({
      max_loss_cents: { type: ["integer", "null"] },
      drawdown: { type: "string", enum: ["static", "trailing", "trailing_eod"], default: "trailing" },
      daily_loss_cents: { type: ["integer", "null"] },
      profit_target_cents: { type: ["integer", "null"] },
    }),
  }, ["id", "name", "starting_balance_cents"]),
  description: "Trading account payload for /records/accounts. Use mode \"replay\" to isolate pretend / bar-replay trades.",
  not: forbidFields(["balance"]),
};

export const DailyReviewInputSchema: OpenApiSchema = {
  ...strictObj({
    id: { type: "string", minLength: 1 },
    user_id: { type: "string" },
    session_date: { type: "string", format: "date" },
    account_id: { type: ["string", "null"] },
    trade_ids: { type: "array", items: { type: "string", minLength: 1 } },
    plan_ids: { type: "array", items: { type: "string", minLength: 1 } },
    points: untrusted({
      type: "array",
      items: strictObj({
        id: { type: "string", minLength: 1 },
        kind: { type: "string", enum: ["went_well", "mistake", "observation", "next_time"] },
        text: untrusted({ type: "string", maxLength: 500 }),
        trade_id: { type: ["string", "null"] },
      }, ["id", "kind", "text"]),
    }),
    lesson: untrusted({ type: "string", maxLength: 500 }),
    status: { type: "string", enum: ["draft", "done"], default: "draft" },
    recorded_at: { type: "string", format: "date-time" },
    updated_at: { type: "string", format: "date-time" },
  }, ["id", "session_date", "recorded_at"]),
  description: "Daily review payload for /records/daily_reviews. One review per (session_date, account_id). Derived totals/cards are forbidden.",
  not: forbidFields(["totals", "cards"]),
};

const intentionsSchema = strictObj(Object.fromEntries(["thesis", "invalidation", "targets", "management", "risk"].map((k) => [k, untrusted({ type: "string", maxLength: 2000 })])));
const plannedLevelSchema = strictObj({
  id: { type: "string", minLength: 1 },
  price_ticks: { type: "integer" },
  price: { type: "number" },
  label: untrusted({ type: "string", minLength: 1, maxLength: 40 }),
  kind: { type: "string", enum: ["level", "zone_low", "zone_high"], default: "level" },
  note: untrusted({ type: "string", maxLength: 200 }),
}, ["id", "price_ticks", "price", "label"]);

export const PlanInputSchema: OpenApiSchema = {
  ...strictObj({
    id: { type: "string", minLength: 1 },
    user_id: { type: "string" },
    session_date: { type: "string", format: "date" },
    symbol: { type: "string", enum: [...SYMBOLS] },
    name: untrusted({ type: "string", minLength: 1, maxLength: 60 }),
    preset: { type: ["string", "null"], enum: ["pre_globex", "pre_market", "pre_power_hour", "pre_moc", "pre_gap_fill", null] },
    anchor_time_utc: { type: ["string", "null"], format: "date-time" },
    created_at: { type: "string", format: "date-time" },
    updated_at: { type: "string", format: "date-time" },
    observations: untrusted({ type: "string", maxLength: 4000 }),
    bias: { type: ["string", "null"], enum: ["bullish", "bearish", "neutral", null] },
    watch_playbook_ids: { type: "array", items: { type: "string", minLength: 1 } },
    levels: untrusted({ type: "array", maxItems: 30, items: plannedLevelSchema }),
    intentions: intentionsSchema,
    revisions: untrusted({
      type: "array",
      items: strictObj({
        id: { type: "string", minLength: 1 },
        saved_at: { type: "string", format: "date-time" },
        after_the_fact: { type: "boolean" },
        observations: untrusted({ type: "string", maxLength: 4000 }),
        bias: { type: ["string", "null"], enum: ["bullish", "bearish", "neutral", null] },
        watch_playbook_ids: { type: "array", items: { type: "string" } },
        levels: untrusted({ type: "array", maxItems: 30, items: plannedLevelSchema }),
        intentions: intentionsSchema,
        archived: { type: "boolean", description: "Whether the plan was archived before this edit. Absent on older revisions." },
      }, ["id", "saved_at"]),
    }),
    archived: { type: "boolean", default: false },
    lesson: untrusted({ type: "string", maxLength: 280 }),
  }, ["id", "session_date", "name"]),
  description: "Planning session payload for /records/plans.",
};

const playbookRuleSchema = strictObj({
  id: { type: "string", minLength: 1 },
  label: untrusted({ type: "string", minLength: 1, maxLength: 80 }),
}, ["id", "label"]);

export const PlaybookInputSchema: OpenApiSchema = {
  ...strictObj({
    id: { type: "string", minLength: 1 },
    user_id: { type: "string" },
    name: untrusted({ type: "string", minLength: 1, maxLength: 40 }),
    default_style: { type: "string", enum: ["scalp", "session_90m", "investment"], default: "scalp" },
    checklist_rules: untrusted({ type: "array", maxItems: 12, items: playbookRuleSchema }),
    archived: { type: "boolean", default: false },
    pinned_example_trade_id: { type: ["string", "null"] },
    version_history: {
      type: "array",
      items: strictObj({
        playbook_id: { type: "string" },
        version: { type: "integer", minimum: 1 },
        created_at: { type: "string", format: "date-time" },
        name: untrusted({ type: "string", minLength: 1, maxLength: 40 }),
        default_style: { type: "string", enum: ["scalp", "session_90m", "investment"] },
        checklist_rules: untrusted({ type: "array", maxItems: 12, items: playbookRuleSchema }),
      }, ["playbook_id", "version", "created_at", "name", "default_style", "checklist_rules"]),
    },
  }, ["id", "name", "checklist_rules"]),
  description: "Playbook payload for /records/playbooks.",
};

export const TradeCheckInputSchema: OpenApiSchema = {
  description: "Pre-flight trade check payload for POST /checks/trade: a draft trade or { id } for a stored trade.",
  oneOf: [
    { ...strictObj({ id: { type: "string", minLength: 1 } }, ["id"]), not: { required: ["symbol"] } },
    { ...strictObj(TRADE_BASE_PROPERTIES, ["symbol", "direction", "entry_time", "entry_price"]), not: forbidFields(TRADE_DERIVED_FIELDS) },
  ],
};

export const MarketTopUpInputSchema: OpenApiSchema = {
  ...strictObj({
    symbol: { type: "string", enum: ["MES", "MES=F"], default: "MES" },
    timeframe: { type: "string", enum: ["1m"], default: "1m" },
    days: { type: "integer", minimum: 1, maximum: 10, description: "Trailing days (1-10) when from/to are omitted." },
    from: { type: "string", format: "date-time", description: "Whole-minute ISO-8601 window start within 29 days." },
    to: { type: "string", format: "date-time", description: "Whole-minute ISO-8601 window end, <= now and <= 10 days after from." },
  }),
  description: "Bounded date-range request for POST /market/top-up. Accepts date coordinates only; prices and bar arrays are forbidden.",
  not: forbidFields(["open", "high", "low", "close", "volume", "bars", "candles", "price"]),
};

export const RecordSettlementInputSchema: OpenApiSchema = {
  ...strictObj({
    symbol: { type: "string", enum: ["MES", "MNQ"] },
    session_date: { type: "string", format: "date" },
    price: { type: "number", exclusiveMinimum: 0, multipleOf: 0.25 },
  }, ["symbol", "session_date", "price"]),
  description: "Trader-stated CME settlement for a real session date. Price must be on the 0.25 tick.",
};

export const TradingViewBarInputSchema: OpenApiSchema = {
  ...strictObj({
    confirmed: { const: true },
    timeframe: { const: "1m" },
    tickerid: { type: "string", enum: ["CME_MINI:MES1!", "CME_MINI:MNQ1!"] },
    symbol: { type: "string", enum: ["MES=F", "MES1!", "MNQ=F", "MNQ1!"] },
    bar_open_ms: { type: "integer", minimum: 60_000, description: "Bar open time in UTC ms (whole-minute aligned)." },
    bar_open_iso: { type: "string", format: "date-time", description: "UTC ISO-8601 string matching bar_open_ms." },
    open: { type: "number", exclusiveMinimum: 0 },
    high: { type: "number", exclusiveMinimum: 0 },
    low: { type: "number", exclusiveMinimum: 0 },
    close: { type: "number", exclusiveMinimum: 0 },
    volume: { type: "number", minimum: 0 },
  }, ["confirmed", "timeframe", "symbol", "tickerid", "bar_open_ms", "bar_open_iso", "open", "high", "low", "close", "volume"]),
  description: "Confirmed 1m bar-close alert payload for POST /market/tradingview.",
};

export const SingletonPrefsInputSchema: OpenApiSchema = {
  ...strictObj({
    shield: { type: "boolean" },
    goldPreset: { type: "string", enum: ["bullion", "champagne", "amber", "platinum"] },
    goldIntensity: { type: "number", minimum: 0, maximum: 1 },
    boxOpacity: { type: "number", minimum: 0.15, maximum: 0.65 },
    palette: { type: "string", enum: ["classic", "blue-orange"] },
    timeZone: { type: "string" },
    showSamples: { type: "boolean" },
    blindReview: { type: "boolean" },
    riskBudgetUsd: { type: "number", minimum: 10, maximum: 100_000 },
    vwapAnchor: { type: "string", enum: ["off", "rth", "globex"] },
    vwapBands: { type: "string", enum: ["off", "1sd", "2sd"] },
    levelLabels: { type: "string", enum: ["tap", "always"] },
    ema200: { type: "boolean" },
    showVolume: { type: "boolean" },
    reviewCardOrientation: { type: "string", enum: ["portrait", "landscape"] },
    accountView: {
      description: "Which accounts the app shows: \"real\" (default), \"all\", or a list of account ids.",
      oneOf: [{ type: "string", enum: ["real", "all"] }, { type: "array", maxItems: 50, items: { type: "string" } }],
    },
    currentFocusByAccount: {
      type: "object",
      additionalProperties: strictObj({
        text: untrusted({ type: "string", maxLength: 500 }),
        sessionDate: { type: "string", format: "date" },
        sourceReviewId: { type: "string" },
        sourceAccountId: { type: ["string", "null"] },
        pinnedAt: { type: "string", format: "date-time" },
      }, ["text", "sessionDate", "sourceReviewId", "pinnedAt"]),
    },
  }),
  description: "Preferences singleton payload for PUT /singletons/prefs.",
};

const tagDefSchema = strictObj({
  id: { type: "string" },
  label: untrusted({ type: "string", minLength: 1, maxLength: 40 }),
  description: untrusted({ type: "string", maxLength: 160 }),
  retired: { type: "boolean", default: false },
  aliases: untrusted({ type: "array", maxItems: 10, items: { type: "string", maxLength: 40 } }),
  playbook_ids: { type: "array", maxItems: 20, items: { type: "string" } },
}, ["label"]);

export const SingletonTagRegistryInputSchema: OpenApiSchema = {
  ...strictObj({
    setup: untrusted({ type: "array", items: tagDefSchema }),
    execution: untrusted({ type: "array", items: tagDefSchema }),
  }),
  description: "Tag registry singleton payload for PUT /singletons/tag_registry.",
};

export const SingletonMoodRegistryInputSchema: OpenApiSchema = {
  ...strictObj({
    version: { type: "integer", minimum: 1 },
    spokes: untrusted({
      type: "array",
      items: strictObj({
        id: { type: "string", minLength: 1 },
        label: untrusted({ type: "string", minLength: 1 }),
        short: { type: "string", minLength: 1 },
        added_in_version: { type: "integer", minimum: 1 },
      }, ["id", "label", "short", "added_in_version"]),
    }),
  }, ["version", "spokes"]),
  description: "Mood spoke registry singleton payload for PUT /singletons/mood_registry.",
};

export const StrategyLabContextInputSchema: OpenApiSchema = {
  ...strictObj({
    symbol: { const: "MES" },
    time: { type: "string", format: "date-time" },
    price: { type: "number", exclusiveMinimum: 0, multipleOf: 0.25 },
    side: { type: "string", enum: ["long", "short"] },
    account_id: { type: ["string", "null"] },
  }, ["symbol", "time", "price", "side"]),
  description: "Read-only mark payload for POST /strategy-lab/context.",
};

export const CollectionRecordInputSchema: OpenApiSchema = {
  type: "object",
  description: "Record payload for collections without a dedicated create schema (balance_checks, calls, challenges, drills, mood_records, mood_candidates, prompt_dismissals).",
  required: ["id"],
  properties: {
    id: { type: "string", minLength: 1 },
    user_id: { type: "string" },
    reason: untrusted({ type: "string" }),
    notes: untrusted({ type: "string" }),
    note: untrusted({ type: "string" }),
  },
  not: forbidFields([...TRADE_DERIVED_FIELDS, "balance", "totals", "cards", "suggestions", "grade", "after_the_fact"]),
};

export const CollectionPatchInputSchema: OpenApiSchema = {
  type: "object",
  description: "Partial update payload for non-trade collections. Derived fields are forbidden.",
  properties: {
    expected_updated_at: { type: "string", format: "date-time" },
    name: untrusted({ type: "string" }),
    lesson: untrusted({ type: "string" }),
    observations: untrusted({ type: "string" }),
    reason: untrusted({ type: "string" }),
    notes: untrusted({ type: "string" }),
    note: untrusted({ type: "string" }),
  },
  not: forbidFields([...TRADE_DERIVED_FIELDS, "balance", "totals", "cards", "suggestions", "grade", "after_the_fact"]),
};

export const TradingViewAckSchema = strictObj({
  accepted: { const: true },
  symbol: { type: "string", enum: ["MES=F", "MNQ=F"] },
  ts: { type: "string", format: "date-time" },
  source: { const: "tradingview" },
}, ["accepted", "symbol", "ts", "source"]);

export const TradingViewErrorSchema = strictObj({ error: { type: "string" } }, ["error"]);

export const TradingViewPositionAckSchema = strictObj({
  accepted: { const: true },
  duplicate: { type: "boolean" },
  event_id: { type: "string" },
  parse_status: { type: "string", enum: ["parsed", "unparsed"] },
}, ["accepted", "duplicate", "event_id"]);

/** A position-alert body is TradingView's default message TEXT or a JSON object with explicit fields. */
export const TradingViewPositionInputSchema: OpenApiSchema = {
  type: ["object", "string"],
  description: "Either a JSON object (ticker, direction, level, price, qty, pnl, time, secret) or TradingView's default position-alert text.",
};

const scopedWorkspace = { type: "string", enum: ["trading", "practice"] };
const scopeId = { type: "string", minLength: 1, maxLength: 200 };
const idList = { type: "array", items: scopeId };
const nullableId = { type: ["string", "null"] };
const nullableWorkspace = { type: ["string", "null"], enum: ["trading", "practice", null] };
const query = (name: string, schema: OpenApiSchema, description: string) => ({ name, in: "query", schema, description });
export const ACCOUNT_SCOPE_QUERY = [
  query("workspace", scopedWorkspace, "Select Trading or Practice. Every explicit account must belong to that workspace."),
  query("account_id", scopeId, "Legacy single-account selector. Use either this or account_ids."),
  { ...query("account_ids", { ...idList, minItems: 1, maxItems: 50 }, "Owned account IDs. Repeat the parameter or supply a comma-separated list."), style: "form", explode: true },
  query("practice_session_id", scopeId, "One owned PracticeSession. Implies Practice and selects its campaign. Any account selector must match that campaign."),
  { ...query("include_replay", { type: "boolean", default: false }, "Legacy mixed Trading and Practice read when no explicit scope is supplied."), deprecated: true },
];
const closed = (properties: Record<string, OpenApiSchema>) => strictObj(properties, Object.keys(properties));
const response = (data: OpenApiSchema) => closed({ ok: { const: true }, data });
const scope = closed({ workspace: nullableWorkspace, account_ids: idList, practice_session_id: nullableId,
  market_date: { type: ["string", "null"], format: "date" }, includes_unassigned: { type: "boolean", description: "Whether unassigned journal trades are eligible." },
  source: { enum: ["default", "explicit", "include_replay"] } });
const integer = { type: "integer", minimum: 0 };
const queueItem = closed({ id: scopeId, account_id: nullableId, symbol: { enum: SYMBOLS }, direction: { enum: ["LONG", "SHORT"] },
  status: { enum: ["open", "closed"] }, entry_time: { type: "string", format: "date-time" }, exit_time: { type: ["string", "null"], format: "date-time" },
  review_status: { enum: ["new", "tagged"] }, playbook_id: nullableId, flagged: { type: "boolean" }, is_sample: { const: false },
  workspace: nullableWorkspace, practice_session_id: nullableId });
const summary = closed({ plan: closed({ state: { enum: ["planned", "unplanned"] } }), counts: closed({ real: integer, replay: integer }),
  review: closed({ state: { enum: ["not-started", "draft", "done"] } }), process: { anyOf: [closed({ followed: integer, total: integer }), { type: "null" }] },
  dataConfidence: closed({ unresolvedFillTimes: integer, missingArchiveSessions: integer, needsAttention: { type: "boolean" }, unverified: { type: "boolean" } }) });
const existingRows = (description: string) => ({ type: "array", items: { type: "object", description } });
const bool = { type: "boolean" };
const nullableCount = { type: ["integer", "null"], minimum: 0 };
const archive = closed({ state: { enum: ["server_unconfigured", "query_failed", "empty_archive", "no_archive_job", "failed_job", "healthy", "attention"] },
  available: bool, symbol: { type: "string" }, newestBarIso: nullableId, coveredSessions: integer, missingRecentSessions: integer,
  missingRecentSessionsProvisional: bool,
  missingRecentSessionDetails: { type: "array", items: closed({ date: { type: "string", format: "date" }, status: { type: ["string", "null"] }, expectedBars: { type: ["integer", "null"] }, receivedBars: { type: ["integer", "null"] }, missingRanges: { type: ["array", "null"], items: { type: "string" } }, seamOnlyMissing: { type: ["boolean", "null"] } }) }, warning: nullableId, lastJob: { anyOf: [closed({ status: { type: "string" }, started_at: nullableId,
    finished_at: nullableId, bars_upserted: integer,
    errorKind: { type: ["string", "null"], enum: ["contract_switch_inside_session", "contract_mismatch", "databento_seam_offset",
      "no_roll_on_record", "unrecognised_contract", "empty_archive", "yahoo_fetch_failed", "store_failed", "unknown", null] } }), { type: "null" }] } });
const dataQuality = closed({ needs_attention: bool, unverified: bool, missing_archive_sessions: nullableCount,
  unresolved_fill_times: integer, unverified_fill_times: nullableCount, archive_status: { anyOf: [archive, { type: "null" }] },
  trades_missing_initial_stop: integer, unreviewed_trades: integer, excluded_sample_count: integer, excluded_replay_count: integer });
const scopedSessionResponse = response(closed({ session_date: { type: "string", format: "date" }, account_id: nullableId,
  account: { type: ["object", "null"], description: "Legacy selected account, if supplied via account_id." }, scope, summary,
  summaries: { anyOf: [closed({ trading: summary, practice: summary }), { type: "null" }] }, replay_count: integer,
  plans: existingRows("Scoped planning session with untrusted text markers."), trades: { type: "array", items: { $ref: "#/components/schemas/TradeRecord" } },
  moods: existingRows("Mood record linked to an included trade."), calls: existingRows("Discretion call with untrusted text markers."),
  daily_review: { type: ["object", "null"], description: "Selected daily review with untrusted text markers." },
  data_quality: dataQuality,
  _untrusted_user_text_fields: { type: "array", items: { type: "string" } } }));

export const AGENT_COMPONENT_SCHEMAS: Record<string, OpenApiSchema> = {
  ReviewQueueResponse: response(closed({ items: { type: "array", items: queueItem }, count: integer, include_replay: { type: "boolean" }, scope })),
  ScopedSessionResponse: scopedSessionResponse,
  Account: AccountInputSchema,
  TradeRecord: TradeRecordSchema,
  CreateTradeInput: CreateTradeInputSchema,
  PatchTradeInput: PatchTradeInputSchema,
  AccountInput: AccountInputSchema,
  DailyReviewInput: DailyReviewInputSchema,
  PlanInput: PlanInputSchema,
  PlaybookInput: PlaybookInputSchema,
  TradeCheckInput: TradeCheckInputSchema,
  MarketTopUpInput: MarketTopUpInputSchema,
  RecordSettlementInput: RecordSettlementInputSchema,
  TradingViewBarInput: TradingViewBarInputSchema,
  TradingViewAck: TradingViewAckSchema,
  TradingViewPositionAck: TradingViewPositionAckSchema,
  TradingViewPositionInput: TradingViewPositionInputSchema,
  TradingViewError: TradingViewErrorSchema,
  SingletonPrefsInput: SingletonPrefsInputSchema,
  SingletonTagRegistryInput: SingletonTagRegistryInputSchema,
  SingletonMoodRegistryInput: SingletonMoodRegistryInputSchema,
  StrategyLabContextInput: StrategyLabContextInputSchema,
  CollectionRecordInput: CollectionRecordInputSchema,
  CollectionPatchInput: CollectionPatchInputSchema,
};
