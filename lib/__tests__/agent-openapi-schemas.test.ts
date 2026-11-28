// #RM-A9 & #RM-A11: explicit OpenAPI 3.1 write-body schemas, untrusted-text markers, headers, and market endpoints.
import test from "node:test";
import assert from "node:assert/strict";
import { buildOpenApiSpec } from "../agent/openapi.ts";
import { UNTRUSTED_TEXT_FIELDS } from "../agent/untrusted-text.ts";

const ORIGIN = "https://mogmine.vercel.app";

interface JsonSchema {
  type?: string | string[];
  additionalProperties?: boolean | JsonSchema;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  not?: JsonSchema;
  $ref?: string;
  "x-untrusted-user-text"?: boolean;
}

interface Param {
  name: string;
  in: string;
}

interface Operation {
  operationId: string;
  "x-mogmine-scope": string;
  security?: Array<Record<string, unknown>>;
  parameters?: Param[];
  requestBody?: { required?: boolean; content?: { "application/json"?: { schema?: JsonSchema } } };
}

interface Spec {
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, JsonSchema>;
  };
  paths: Record<string, Record<string, Operation>>;
}

const spec = buildOpenApiSpec(ORIGIN) as unknown as Spec;
const schemas = spec.components.schemas;

const forbiddenRequiredOf = (schema: JsonSchema): string[] =>
  (schema.not?.anyOf ?? []).flatMap((branch) => branch.required ?? []);

test("components.schemas contains all named OpenAPI write and component schemas", () => {
  const expected = [
    "Ok",
    "Error",
    "Account",
    "TradeRecord",
    "CreateTradeInput",
    "PatchTradeInput",
    "AccountInput",
    "DailyReviewInput",
    "PlanInput",
    "PlaybookInput",
    "TradeCheckInput",
    "MarketTopUpInput",
    "TradingViewBarInput",
    "TradingViewAck",
    "TradingViewError",
    "SingletonPrefsInput",
    "SingletonTagRegistryInput",
    "SingletonMoodRegistryInput",
    "StrategyLabContextInput",
    "CollectionRecordInput",
    "CollectionPatchInput",
  ];
  for (const name of expected) {
    assert.ok(schemas[name], `missing components.schemas.${name}`);
  }
});

test("all requestBody operations reference component schemas instead of bare additionalProperties: true objects", () => {
  const withBody: Array<[string, string]> = [
    ["/records/{type}", "post"],
    ["/records/{type}/{id}", "patch"],
    ["/singletons/{key}", "put"],
    ["/checks/trade", "post"],
    ["/strategy-lab/context", "post"],
    ["/market/top-up", "post"],
    ["/market/tradingview", "post"],
  ];

  for (const [route, method] of withBody) {
    const op = spec.paths[route]?.[method];
    assert.ok(op, `missing operation ${method.toUpperCase()} ${route}`);
    const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
    assert.ok(bodySchema, `missing requestBody schema on ${method.toUpperCase()} ${route}`);
    assert.notEqual(bodySchema.additionalProperties, true, `${method.toUpperCase()} ${route} must not use additionalProperties: true`);

    if (bodySchema.$ref) {
      assert.match(bodySchema.$ref, /^#\/components\/schemas\/[A-Za-z0-9_]+$/);
    } else {
      assert.ok(Array.isArray(bodySchema.oneOf) && bodySchema.oneOf.length > 0, `${method.toUpperCase()} ${route} must use $ref or oneOf`);
      for (const branch of bodySchema.oneOf) {
        assert.match(branch.$ref ?? "", /^#\/components\/schemas\/[A-Za-z0-9_]+$/);
      }
    }
  }
});

test("write routes document Idempotency-Key, If-Match, and X-MogMine-Reason headers cleanly", () => {
  const headerNames = (route: string, method: string) =>
    (spec.paths[route]?.[method]?.parameters ?? []).filter((p) => p.in === "header").map((p) => p.name);

  assert.deepEqual(headerNames("/records/{type}", "post").sort(), ["Idempotency-Key", "X-MogMine-Reason"]);
  assert.deepEqual(headerNames("/records/{type}/{id}", "patch").sort(), ["If-Match", "X-MogMine-Reason"]);
  assert.deepEqual(headerNames("/records/{type}/{id}", "delete"), ["X-MogMine-Reason"]);
  assert.deepEqual(headerNames("/records/{type}/{id}/archive", "post"), ["X-MogMine-Reason"]);
  assert.deepEqual(headerNames("/singletons/{key}", "put").sort(), ["If-Match", "X-MogMine-Reason"]);
  assert.deepEqual(headerNames("/market/top-up", "post"), ["X-MogMine-Reason"]);
});

test("POST /market/top-up and POST /market/tradingview are documented with strict schemas", () => {
  const topUp = spec.paths["/market/top-up"]?.post;
  assert.ok(topUp);
  assert.equal(topUp.operationId, "topUpMarketArchive");
  assert.equal(topUp["x-mogmine-scope"], "write");
  assert.equal(topUp.requestBody?.content?.["application/json"]?.schema?.$ref, "#/components/schemas/MarketTopUpInput");

  const topUpSchema = schemas.MarketTopUpInput;
  assert.equal(topUpSchema.additionalProperties, false);
  assert.deepEqual(Object.keys(topUpSchema.properties ?? {}).sort(), ["days", "from", "symbol", "timeframe", "to"]);
  const forbiddenTopUp = forbiddenRequiredOf(topUpSchema);
  for (const field of ["open", "high", "low", "close", "volume", "bars", "candles", "price"]) {
    assert.ok(forbiddenTopUp.includes(field), `MarketTopUpInput must forbid ${field}`);
  }

  const tv = spec.paths["/market/tradingview"]?.post;
  assert.ok(tv);
  assert.equal(tv.operationId, "ingestTradingViewBar");
  assert.equal(tv["x-mogmine-scope"], "write");
  assert.deepEqual(tv.security, [{ tradingViewWebhookAuth: [] }]);
  assert.ok(spec.components.securitySchemes.tradingViewWebhookAuth);
  assert.equal(tv.requestBody?.content?.["application/json"]?.schema?.$ref, "#/components/schemas/TradingViewBarInput");

  const tvSchema = schemas.TradingViewBarInput;
  assert.equal(tvSchema.additionalProperties, false);
  assert.deepEqual(
    [...(tvSchema.required ?? [])].sort(),
    ["bar_open_iso", "bar_open_ms", "close", "confirmed", "high", "low", "open", "symbol", "tickerid", "timeframe", "volume"],
  );
});

test("untrusted user-authored text fields carry x-untrusted-user-text: true", () => {
  const checks: Array<[string, readonly string[]]> = [
    ["CreateTradeInput", UNTRUSTED_TEXT_FIELDS.trades],
    ["PatchTradeInput", UNTRUSTED_TEXT_FIELDS.trades],
    ["DailyReviewInput", UNTRUSTED_TEXT_FIELDS.daily_reviews],
    ["PlanInput", UNTRUSTED_TEXT_FIELDS.plans],
    ["PlaybookInput", UNTRUSTED_TEXT_FIELDS.playbooks],
    ["AccountInput", UNTRUSTED_TEXT_FIELDS.accounts],
    ["SingletonTagRegistryInput", UNTRUSTED_TEXT_FIELDS.tag_registry],
    ["SingletonMoodRegistryInput", UNTRUSTED_TEXT_FIELDS.mood_registry],
  ];

  for (const [schemaName, fields] of checks) {
    const props = schemas[schemaName].properties ?? {};
    for (const field of fields) {
      assert.equal(props[field]?.["x-untrusted-user-text"], true, `${schemaName}.${field} must mark x-untrusted-user-text`);
    }
  }
  assert.equal(schemas.DailyReviewInput.properties?.points?.items?.properties?.text?.["x-untrusted-user-text"], true);
});

test("CreateTradeInput and PatchTradeInput enforce required fields, note/risk/version fields, and forbid derived fields", () => {
  const create = schemas.CreateTradeInput;
  const patch = schemas.PatchTradeInput;

  assert.equal(create.additionalProperties, false);
  assert.equal(patch.additionalProperties, false);
  assert.deepEqual([...(create.required ?? [])].sort(), ["direction", "entry_price", "entry_time", "id", "symbol"]);
  assert.equal(patch.required, undefined);

  for (const field of ["note", "pre_trade_thesis", "management_notes", "post_exit_notes", "stated_risk_r", "playbook_version"]) {
    assert.ok(create.properties?.[field], `CreateTradeInput missing ${field}`);
    assert.ok(patch.properties?.[field], `PatchTradeInput missing ${field}`);
  }
  assert.ok(patch.properties?.expected_updated_at, "PatchTradeInput missing expected_updated_at");

  const derived = ["net_pnl", "r_multiple", "hold_seconds", "candles", "mae_price", "mfe_price", "pnl_cents", "result_r", "risk_r"];
  for (const schema of [create, patch]) {
    const forbidden = forbiddenRequiredOf(schema);
    for (const field of derived) {
      assert.equal(schema.properties?.[field], undefined, `${field} must not be a writable property`);
      assert.ok(forbidden.includes(field), `${field} must be listed in not.anyOf`);
    }
  }
});
