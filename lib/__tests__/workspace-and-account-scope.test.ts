import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { filterToAccountView } from "../account-view.ts";
import { makeAccount } from "../accounts.ts";
import { buildScopedReviewQueue, parseAccountScopeParams, readAgentPracticeSession, resolveAgentAccountScope } from "../agent/account-scope-params.ts";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import { buildOpenApiSpec } from "../agent/openapi.ts";
import type { AgentServerDeps } from "../agent/server-auth.ts";
import { buildAgentSessionModel, handleAgentSessionRoute } from "../agent/session.ts";
import { generateAgentToken } from "../agent/tokens.ts";
import { reasonChipsFor } from "../calls.ts";
import { sanitizeCall } from "../calls-sanitize.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { makeDailyReview } from "../daily-review.ts";
import { DEFAULT_MOOD_REGISTRY, userMoodRecord } from "../mood.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import { newPlanningSession } from "../plans.ts";
import { practiceSessionResume, type PracticeSession } from "../practice-sessions.ts";
import { sanitizePrefs } from "../prefs-sanitize.ts";
import { computeScopedRunningStats } from "../split-stats.ts";
import { normalizeTrade, DEFAULT_OWNER_USER_ID } from "../trades.ts";
import { DEFAULT_WORKSPACE_RESUME, resolveActiveWriteAccount, resolveLandingDecision } from "../workspace-state.ts";
import { createFakeSupabase } from "./fake-supabase.ts";

const owner = DEFAULT_OWNER_USER_ID;
const date = "2026-10-14";
const marketTime = `${date}T15:00:00Z`;
const actualTime = "2026-11-29T18:00:00Z";
const make = (id: string, mode: "live" | "eval" | "replay") => makeAccount({ id, mode, name: id, now: actualTime, starting_balance_cents: 5_000_000 });
const accounts = [make("live", "live"), make("eval", "eval"), make("campaign", "replay"), make("other-campaign", "replay")];
const trade = (id: string, account_id: string | null, practice_session_id: string | null = null, is_sample = false, entry_time = marketTime) => ({
  ...normalizeTrade({ id, account_id, symbol: "MES", direction: "LONG", quantity: 1, entry_time,
    exit_time: `${date}T15:05:00Z`, entry_price: 6000, exit_price: 6004, initial_stop_price: 5996, note: "Private", is_sample }),
  practice_session_id,
});
const trades = [trade("live-row", "live"), trade("eval-row", "eval"), trade("first", "campaign"), trade("second", "campaign", "pass-2"),
  trade("other", "other-campaign", "pass-1"), trade("orphan", "gone"), trade("unassigned", null), trade("sample", "campaign", "pass-1", true),
  trade("bad-trading-link", "live", "pass-1"), trade("wrong-date", "campaign", "pass-1", false, "2026-10-13T15:00:00Z")];
const pass: PracticeSession = {
  id: "pass-1", account_id: "campaign", user_id: owner, title: "First pass", market_date: date, cursor_time: marketTime,
  playbook_id: null, playbook_version: null, plan_id: "practice-plan", trade_ids: ["first", "second", "other"],
  call_ids: ["practice-skip"], review_id: "practice-review", lesson: "", status: "paused",
  started_at: actualTime, updated_at: actualTime, completed_at: null,
};
const plans = ["trading-plan", "practice-plan", "other-pass-plan"].map((id) => newPlanningSession({ id, name: id, session_date: date,
  now: actualTime, symbol: "MES", preset: null, anchor_time_utc: null, observations: "", bias: null, watch_playbook_ids: [], levels: [] }));
const dailyReviews = [makeDailyReview({ id: "trading-review", session_date: date, recorded_at: actualTime }),
  makeDailyReview({ id: "practice-review", session_date: date, recorded_at: actualTime, account_id: "campaign" })];
const moods = trades.map(({ id }) => userMoodRecord({ id, trade_id: id, now: actualTime, captured_at: marketTime }, DEFAULT_MOOD_REGISTRY, { calm: 1 }));
const calls = [["practice-skip", null], ["other-cut", "second"]].map(([id, trade_id]) => {
  const kind = trade_id ? "cut" : "skip";
  const reason = reasonChipsFor(kind)[0];
  const call = sanitizeCall({ id, trade_id, kind, made_at: marketTime, recorded_at: actualTime,
    reasons: [{ id: reason.id, label: reason.label, family: reason.family }], note: "Untrusted" });
  assert.ok(call);
  return call;
});

function parse(query: string) {
  const result = parseAccountScopeParams(new URLSearchParams(query));
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}
function models(query: string, practiceSession?: PracticeSession) {
  const params = parse(query);
  const scoped = resolveAgentAccountScope(params, accounts, practiceSession);
  assert.ok(scoped.ok, JSON.stringify(scoped));
  const session = buildAgentSessionModel({ date, ...{ accounts, trades, plans, dailyReviews, moods, calls }, scope: scoped.value, accountId: params.accountId });
  assert.ok(session.ok, JSON.stringify(session));
  return { session: session.value, queue: buildScopedReviewQueue(trades, accounts, scoped.value, params.includeReplay) };
}
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id).sort();

test("scope parsing rejects malformed or ambiguous input and validates account combinations", () => {
  for (const query of ["workspace=lab", "workspace=practice&workspace=trading", "account_ids=live,,eval", "account_id=live&account_ids=eval",
    "account_ids=", "include_replay=1", "practice_session_id=", "workspace=trading&practice_session_id=pass-1"]) {
    assert.equal(parseAccountScopeParams(new URLSearchParams(query)).ok, false, query);
  }
  for (const query of ["account_ids=live,missing", "workspace=trading&account_ids=live,campaign", "workspace=practice&account_id=live",
    "practice_session_id=pass-1&account_ids=campaign,other-campaign", "practice_session_id=missing"]) {
    assert.equal(resolveAgentAccountScope(parse(query), accounts, pass).ok, false, query);
  }
  assert.deepEqual(parse("account_ids=live,eval&account_ids=live").accountIds, ["live", "eval"]);
});

test("explicit Trading account set agrees across account view, session, queue and running stats", () => {
  const { session, queue } = models("workspace=trading&account_ids=live&account_ids=eval&include_replay=true");
  const clean = trades.filter((row) => row.practice_session_id == null);
  const visible = filterToAccountView(clean, accounts, ["live", "eval"]);
  assert.deepEqual(ids(session.trades), ids(visible));
  assert.deepEqual(ids(queue.items), ids(visible));
  assert.equal(session.summary.counts.real, computeScopedRunningStats(clean, accounts, ["live", "eval"], { now: Date.parse(actualTime) }).trading?.overall.tradeCount);
  assert.deepEqual(session.plans, []);
  assert.deepEqual(queue.scope, session.scope);
  assert.equal(queue.scope.source, "explicit");
  assert.ok(queue.items.every((item) => item.workspace === "trading" && !("note" in item)));
});

test("legacy queue alias and explicit mixed reads keep Trading and Practice summaries separate", () => {
  const defaults = models("");
  assert.deepEqual(ids(defaults.queue.items), ["eval-row", "live-row", "unassigned"]);
  assert.equal(defaults.session.data_quality.excluded_replay_count, 3);
  const { session, queue } = models("include_replay=true");
  assert.equal(queue.include_replay, true);
  assert.equal(queue.scope.source, "include_replay");
  assert.deepEqual(session.summaries?.trading.counts, { real: 3, replay: 0 });
  assert.deepEqual(session.summaries?.practice.counts, { real: 0, replay: 3 });
  const mixed = models("account_ids=live,campaign");
  assert.deepEqual(ids(mixed.session.trades), ["first", "live-row", "second"]);
  assert.deepEqual(mixed.session.summaries?.practice.counts, { real: 0, replay: 2 });
  assert.equal(models("account_id=campaign").session.scope.workspace, "practice");
});

test("a Practice pass isolates same-day trades, moods, plan, review and standalone calls", () => {
  const { session, queue } = models("practice_session_id=pass-1", pass);
  assert.deepEqual(ids(session.trades), ["first"]);
  assert.deepEqual(ids(session.plans), ["practice-plan"]);
  assert.deepEqual(ids(session.moods), ["first"]);
  assert.deepEqual(ids(session.calls), ["practice-skip"]);
  assert.equal(session.daily_review?.id, "practice-review");
  assert.deepEqual(queue.scope, { workspace: "practice", account_ids: ["campaign"], practice_session_id: "pass-1", market_date: date,
    includes_unassigned: false, source: "explicit" });
  assert.deepEqual(queue.items.map((row) => [row.id, row.workspace, row.practice_session_id]), [["first", "practice", "pass-1"]]);
});

test("session HTTP uses the owner client and historical date, rejects conflicts, and audits both", async () => {
  const db = createFakeSupabase(owner);
  db.tables.set("mogmine_practice_sessions", [pass, { ...pass, id: "foreign", user_id: "other-owner" }].map((record) => ({
    id: record.id, user_id: record.user_id, record, created_at: actualTime, updated_at: actualTime,
  })));
  const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
  for (const account of accounts) assert.ok((await repo.accounts.put(owner, account)).ok);
  for (const row of trades.slice(0, 4)) assert.ok((await repo.trades.put(owner, row)).ok);
  const token = generateAgentToken().token;
  const audits: Record<string, unknown>[] = [];
  const deps = {
    env: { url: "https://example.test", anonKey: "anon", serviceKey: "service", adapter: "supabase" }, now: () => Date.parse(actualTime),
    admin: {
      from(table: string) {
        if (table === "mogmine_agent_tokens") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "key", user_id: owner, scopes: ["read"], revoked_at: null }, error: null }) }) }), update: () => ({ eq: async () => ({ error: null }) }) };
        assert.equal(table, "mogmine_agent_audit");
        return { insert: async (row: Record<string, unknown>) => { audits.push(row); return { error: null }; } };
      },
      auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@example.test" } }, error: null }),
        generateLink: async () => ({ data: { properties: { hashed_token: "mock" } }, error: null }) } },
    },
    anon: { auth: { verifyOtp: async () => ({ data: { session: { access_token: "test", expires_at: Date.parse(actualTime) / 1000 + 3600 } }, error: null }) } },
    userClient: () => db,
  } as unknown as AgentServerDeps;
  const get = (query: string) => handleAgentSessionRoute(new Request(`https://mogmine.test/api/v1/session?${query}`, {
    headers: { authorization: `Bearer ${token}` },
  }), { deps, archiveStatus: null });
  const accepted = await get("practice_session_id=pass-1");
  assert.equal(accepted.status, 200);
  const { data } = await accepted.json();
  assert.equal(data.session_date, date);
  assert.deepEqual(ids(data.trades), ["first"]);
  assert.equal((await get("practice_session_id=pass-1&date=2026-10-15")).status, 400);
  assert.equal((await get("practice_session_id=foreign")).status, 400);
  const tradesReadCount = db.calls.filter((call) => call === "select mogmine_trades").length;
  assert.equal((await get("workspace=practice&account_ids=live")).status, 400);
  assert.equal(db.calls.filter((call) => call === "select mogmine_trades").length, tradesReadCount);
  // Reads go through the owner-scoped command layer (#185a): another owner's commands cannot see the pass.
  const foreignCommands = createJournalCommands(createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories, "other-owner");
  assert.equal((await readAgentPracticeSession(foreignCommands, "other-owner", "pass-1")).ok, false);
  assert.deepEqual(audits.map((row) => row.status), [200, 400, 400, 400]);
  assert.ok(db.calls.some((call) => call === "select mogmine_practice_sessions"));
});

test("agent journal write leaves Lab and Practice resume state and explicit write destinations intact", async () => {
  const resume = { ...DEFAULT_WORKSPACE_RESUME, lastWorkspace: "lab" as const, practice: practiceSessionResume(pass),
    lab: { projectId: "lab-project", recipeId: "recipe", runId: "hypothetical-run", tab: "validation" } };
  const writeTargets = { trading: "eval", practice: "campaign" };
  const prefs = sanitizePrefs({ activeWorkspace: "lab", workspaceResume: resume, writeAccountByWorkspace: writeTargets,
    viewByWorkspace: { trading: ["live"], practice: ["other-campaign"] } });
  const db = createFakeSupabase(owner);
  const repo = createSupabaseAdapter({ client: db, candles: createMemoryCandleStore() }).repositories;
  assert.ok((await repo.prefs.put(owner, prefs)).ok);
  assert.ok((await repo.accounts.put(owner, accounts[0])).ok);
  const commands = createJournalCommands(repo, owner);
  const before = await commands.readSingleton("prefs");
  const saved = await dispatchAgentRoute({ kind: "create", type: "trades", body: trade("agent-row", "live") },
    commands, { userId: owner, tokenId: "key", scopes: ["write"] }, { nowMs: Date.parse(actualTime) });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.deepEqual(await commands.readSingleton("prefs"), before);
  assert.equal(resolveActiveWriteAccount("trading", writeTargets, accounts)?.id, "eval");
  assert.equal(resolveActiveWriteAccount("lab", writeTargets, accounts), null);
  assert.deepEqual(resolveLandingDecision({ hasPriorLaunch: true, resume, accounts }), { workspace: "lab", screen: "projects", resume: resume.lab });
  assert.deepEqual(resolveLandingDecision({ hasPriorLaunch: true, resume: { ...resume, lastWorkspace: "practice" }, accounts }),
    { workspace: "practice", screen: "session", resume: resume.practice });
});

test("OpenAPI limits named scope parameters and typed envelopes to their read operations", () => {
  const { paths, components } = buildOpenApiSpec("https://mogmine.test") as {
    paths: Record<string, Record<string, { parameters: { name: string; deprecated?: boolean }[]; responses: Record<string, { content: Record<string, { schema: { $ref: string } }> }> }>>;
    components: { schemas: Record<string, { additionalProperties: boolean }> };
  };
  for (const [path, schema] of [["/session", "ScopedSessionResponse"], ["/review-queue", "ReviewQueueResponse"]]) {
    const get = paths[path].get;
    assert.deepEqual(get.parameters.map(({ name }) => name).slice(-5), ["workspace", "account_id", "account_ids", "practice_session_id", "include_replay"]);
    assert.equal(get.parameters.at(-1)?.deprecated, true);
    assert.equal(get.responses["200"].content["application/json"].schema.$ref, `#/components/schemas/${schema}`);
    assert.equal(components.schemas[schema].additionalProperties, false);
    assert.ok(get.responses["400"]);
  }
  // Records list: `workspace` is a journal_entries field filter (422 on other types), not a
  // generic scope parameter; pass recovery also needs `practice_session_id` and `offset` here.
  const recordParams = paths["/records/{type}"].get.parameters.map(({ name }) => name);
  assert.ok(recordParams.includes("workspace") && recordParams.includes("practice_session_id") && recordParams.includes("offset"));
});

test("new ad hoc account-classification filters fail the source guard", () => {
  const allowed = new Set(["lib/account-view.ts", "lib/accounts.ts", "components/AccountViewPicker.tsx", "components/AccountsSection.tsx"]);
  // Exact baseline expressions in read-only files. Their removal is allowed without updating this test.
  const baseline = new Set([
    "components/TodayScreen.tsx:accounts.accounts.filter((account) => isReplayAccount(account))",
    "components/AccountGuardrailsCard.tsx:activeAccounts.filter((item) => !isReplayAccount(item))",
    "lib/challenges.ts:opts.accounts.filter(isReplayAccount)",
  ]);
  const classifiers = /^(isReplayAccount|isPracticeAccount)$/;
  const violations: string[] = [];
  const containsClassifier = (node: ts.Node): boolean => ts.isIdentifier(node) && classifiers.test(node.text)
    || Boolean(ts.forEachChild(node, (child) => containsClassifier(child) || undefined));
  for (const dir of ["app", "components", "lib"]) {
    for (const name of readdirSync(dir, { recursive: true })) {
      const path = `${dir}/${name}`;
      if (!/\.tsx?$/.test(path) || path.includes("/__tests__/") || allowed.has(path)) continue;
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "filter"
          && node.arguments[0] && containsClassifier(node.arguments[0])) {
          const location = `${path}:${node.getText(source)}`;
          if (!baseline.delete(location)) violations.push(location);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  assert.deepEqual(violations, []);
});
