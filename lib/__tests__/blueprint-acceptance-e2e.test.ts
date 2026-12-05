import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccount } from "../accounts.ts";
import { createCandleLoader } from "../agent/candles.ts";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import type { AgentWho, TradeDerived } from "../agent/dispatch.ts";
import { claimIdempotent, completeIdempotent, readIdempotencyKey, requestHash } from "../agent/idempotency.ts";
import type { IdempotencyRecord, IdempotencyTable } from "../agent/idempotency.ts";
import { __resetAgentSessionCache, type AgentQuery, type AgentServerDeps, type AgentTable, type TokenRow } from "../agent/server-auth.ts";
import { buildAgentSessionModel, handleAgentSessionRoute, type AgentSessionPayload } from "../agent/session.ts";
import { generateAgentToken } from "../agent/tokens.ts";
import { runTradeCheck } from "../agent/trade-check.ts";
import type { VocabularyPayload } from "../agent/vocabulary.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { makeDailyReview, proposePlanIds, proposeTradeIds } from "../daily-review.ts";
import { describeTrade } from "../describe.ts";
import { formatR } from "../format.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Stored } from "../persistence/contract.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";
import { createPlannedLevel, isAfterTheFact, newPlanningSession } from "../plans.ts";
import { labView } from "../playbook-lab.ts";
import { checklistFor, EXECUTION_TAGS, PLAYBOOK_SEEDS, SETUP_TAGS } from "../playbooks.ts";
import { DEFAULT_PREFS } from "../prefs-sanitize.ts";
import { resolveRSize, resultR, riskCents, riskR, sizeContractsAtLeast } from "../r-size.ts";
import { dayStats, runningStats } from "../selectors.ts";
import { equityIndexSessionBounds, sessionDate } from "../session.ts";
import { shareCardContent } from "../shareCard.ts";
import { observeTrade } from "../trade-bar-validation.ts";
import { deriveTrade, fromLegacy, stopAtExit } from "../trade-document.ts";
import { buildMarks } from "../trade-marks.ts";
import type { FlagMark, ZoneMark } from "../trade-marks.ts";
import { addStopMovePatch, candleCacheKey, closeTradePatch, DEFAULT_OWNER_USER_ID, excursions, normalizeTrade, tradePnl } from "../trades.ts";
import type { Candle, TradeRecord } from "../trades.ts";

const MINUTE_MS = 60_000;
const SESSION_DAY = "2026-11-24"; // Tuesday
const PLAN_ISO = "2026-11-24T14:00:00Z";
const ANCHOR_ISO = "2026-11-24T14:30:00Z";
const ENTRY_ISO = "2026-11-24T15:00:00Z";
const STOP_MOVE_ISO = "2026-11-24T15:03:00Z";
const EXIT_ISO = "2026-11-24T15:06:00Z";
const NOW_OPEN_MS = Date.parse("2026-11-24T15:02:00Z");
const NOW_CLOSE_MS = Date.parse("2026-11-24T22:05:00Z");
const NOW_CLOSE_ISO = new Date(NOW_CLOSE_MS).toISOString();
const WHO: AgentWho = { userId: DEFAULT_OWNER_USER_ID, tokenId: "tok-e2e", scopes: ["read", "write"] };

function buildSessionBars(): Candle[] {
  const { open, close } = equityIndexSessionBounds(SESSION_DAY);
  const overrides = new Map<number, [number, number, number, number]>([
    [Date.parse("2026-11-24T15:00:00Z"), [7000, 7001, 6999, 7000.5]],
    [Date.parse("2026-11-24T15:01:00Z"), [7000.5, 7004, 6997, 7003]],
    [Date.parse("2026-11-24T15:02:00Z"), [7003, 7008, 7000, 7007]],
    [Date.parse("2026-11-24T15:03:00Z"), [7007, 7012, 7004, 7011]],
    [Date.parse("2026-11-24T15:04:00Z"), [7011, 7016, 7008, 7015]],
    [Date.parse("2026-11-24T15:05:00Z"), [7015, 7019, 7012, 7018]],
    [Date.parse("2026-11-24T15:06:00Z"), [7018, 7021, 7017, 7020]],
  ]);
  const bars: Candle[] = [];
  for (let t = open; t < close; t += MINUTE_MS) {
    const [o, h, l, c] = overrides.get(t) ?? [7000, 7010, 6996, 7002];
    bars.push({ time: t, open: o, high: h, low: l, close: c, volume: 120 });
  }
  return bars;
}

function makeFakeProvider(bars: readonly Candle[]): MarketDataProvider {
  return {
    name: "Yahoo Finance",
    resolveProviderSymbol: (symbol) => `${symbol}=F`,
    getCandles: async ({ from, to }) => bars.filter((b) => b.time >= from.getTime() && b.time < to.getTime()),
    supportsTickData: () => false,
  };
}

function makeMemoryIdempotencyTable(): IdempotencyTable {
  const rows = new Map<string, IdempotencyRecord>();
  const keyOf = (f: Record<string, string>) => `${f.user_id ?? ""}|${f.endpoint ?? ""}|${f.idempotency_key ?? ""}`;
  const mutate = (run: (f: Record<string, string>) => void) => {
    const f: Record<string, string> = {};
    const m = {
      eq(col: string, val: string) { f[col] = val; return m; },
      then<R = { error: null }>(cb?: ((v: { error: null }) => R | PromiseLike<R>) | null): PromiseLike<R> {
        run(f);
        return Promise.resolve({ error: null }).then(cb ?? undefined);
      },
    };
    return m;
  };
  return {
    select() {
      const f: Record<string, string> = {};
      const q = { eq(c: string, v: string) { f[c] = v; return q; }, maybeSingle: async () => ({ data: rows.get(keyOf(f)) ?? null, error: null }) };
      return q;
    },
    async insert(row) {
      const k = `${row.user_id}|${row.endpoint}|${row.idempotency_key}`;
      if (rows.has(k)) return { error: { message: "duplicate key" } };
      rows.set(k, { ...(row as unknown as IdempotencyRecord), created_at: new Date(NOW_OPEN_MS).toISOString() });
      return { error: null };
    },
    update: (patch) => mutate((f) => {
      const cur = rows.get(keyOf(f));
      if (cur && cur.payload_hash === f.payload_hash && cur.state === f.state) rows.set(keyOf(f), { ...cur, ...(patch as Partial<IdempotencyRecord>) });
    }),
    delete: () => mutate((f) => { rows.delete(keyOf(f)); }),
  };
}

function makeMockAgentDeps(nowFn: () => number): AgentServerDeps {
  const tokenRow: TokenRow = { id: WHO.tokenId, user_id: WHO.userId, scopes: WHO.scopes, revoked_at: null };
  const queryOf = <T>(data: T | null): AgentQuery<T> => {
    const q: AgentQuery<T> = { eq: () => q, maybeSingle: async () => ({ data, error: null }), then: (ok, err) => Promise.resolve({ data, error: null }).then(ok, err) };
    return q;
  };
  const table: AgentTable = { select: () => queryOf(tokenRow), update: () => queryOf(null), insert: async () => ({ error: null }) };
  const session = async () => ({ data: { session: { access_token: "acc-e2e", refresh_token: "ref-e2e", expires_at: Math.floor(nowFn() / 1000) + 3600 } }, error: null });
  return {
    env: { adapter: "supabase", url: "https://mock.supabase.co", anonKey: "anon", serviceKey: "svc" },
    admin: {
      from: () => table,
      auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@mogmine.test" } }, error: null }), generateLink: async () => ({ data: { properties: { hashed_token: "otp-e2e" } }, error: null }) } },
    },
    anon: { auth: { verifyOtp: session, refreshSession: session } },
    userClient: () => ({ from: () => { throw new Error("unexpected direct userClient call"); }, rpc: async () => ({ data: null, error: null }) }),
    now: nowFn,
  };
}

test("MOGMINE-BLUEPRINT §6: 11-step end-to-end trading-day lifecycle", async () => {
  let clockMs = Date.parse(PLAN_ISO);
  const adapter = createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore(), now: () => new Date((clockMs += 1000)).toISOString() });
  const commands = createJournalCommands(adapter.repositories, DEFAULT_OWNER_USER_ID, { now: () => clockMs });
  const sessionBars = buildSessionBars();
  const provider = makeFakeProvider(sessionBars);

  for (const pb of PLAYBOOK_SEEDS) assert.equal((await commands.read("playbooks", pb.id)).ok, true);
  assert.equal((await commands.writeSingleton("prefs", DEFAULT_PREFS)).ok, true);

  // Step 1: Account with fixed $300 (30_000 cents) 1R + isolated replay account
  const account = makeAccount({ id: "acct-eval-1", name: "Topstep 50k Eval", starting_balance_cents: 5_000_000, now: PLAN_ISO, r_size_cents: 30_000, mode: "eval" });
  const replayAccount = makeAccount({ id: "acct-replay-1", name: "Bar Replay", starting_balance_cents: 5_000_000, now: PLAN_ISO, r_size_cents: 30_000, mode: "replay" });
  assert.equal((await commands.create("accounts", account)).ok, true);
  assert.equal((await commands.create("accounts", replayAccount)).ok, true);
  assert.equal(account.r_size_cents, 30_000);

  // Step 2: Pre-session plan (bias, planned levels, watched playbook)
  const levelOnl = createPlannedLevel({ id: "lvl-onl", price: 6998, symbol: "MES", label: "ONL" });
  assert.ok(levelOnl);
  const plan = newPlanningSession({
    id: "plan-tue-ny", session_date: SESSION_DAY, name: "Tuesday NY Open", preset: "pre_market",
    anchor_time_utc: ANCHOR_ISO, observations: "Watch ONL reclaim into ORB drive.",
    bias: "bullish", watch_playbook_ids: ["orb-reclaim"], levels: [levelOnl], symbol: "MES", now: PLAN_ISO,
  });
  assert.equal(isAfterTheFact(plan.created_at, plan.anchor_time_utc), false);
  assert.equal((await commands.create("plans", plan)).ok, true);

  // Step 3: Open trade via Agent API (vocabulary + trade-check + Idempotency-Key)
  const vocabRes = await dispatchAgentRoute({ kind: "vocabulary" }, commands, WHO);
  assert.equal(vocabRes.status, 200);
  const vocab = (vocabRes.body as { data: VocabularyPayload }).data;
  assert.equal(vocab.accounts.find((a) => a.id === account.id)?.r_size_cents, 30_000);
  assert.ok(vocab.playbooks.some((p) => p.id === "orb-reclaim"));

  const sized = sizeContractsAtLeast(7_500, 20, "MES"); // 0.25R on $300 with 5-pt (20-tick) stop = 3 MES
  assert.deepEqual(sized, { contracts: 3, actualRiskCents: 7_500, overshootCents: 0 });
  const openDraft: Record<string, unknown> = {
    id: "trade-tue-1", account_id: account.id, symbol: "MES", direction: "LONG", status: "open",
    entry_time: ENTRY_ISO, exit_time: null, entry_price: 7000, exit_price: null,
    initial_stop_price: 6995, initial_stop_set_at: ENTRY_ISO, stop_loss_price: 6995,
    planned_target_price: 7020, quantity: sized.contracts, stated_risk_r: 0.25,
    playbook_id: "orb-reclaim", quick_tags: ["Opening Drive", "A+ Patience"],
    checklist_state: checklistFor("orb-reclaim"),
    pre_trade_thesis: "Reclaimed overnight low with strong opening drive.",
    note: "Clean ORB reclaim entry.",
  };

  clockMs = NOW_OPEN_MS;
  const openCheck = await runTradeCheck({ kind: "draft", body: openDraft }, { commands, loader: createCandleLoader({ provider, now: () => NOW_OPEN_MS }), limitKey: WHO.tokenId, now: NOW_OPEN_MS });
  assert.equal(openCheck.ok, true);
  if (!openCheck.ok) return;
  assert.equal(openCheck.data.refusal, null);
  assert.equal(openCheck.data.fills[0].match, "stated");
  assert.equal(openCheck.data.derived.risk_cents, 7_500);
  assert.equal(openCheck.data.derived.risk_r, 0.25);
  assert.equal(openCheck.data.derived.result_r, null);

  const idempotency = makeMemoryIdempotencyTable();
  const postCreateWithIdempotency = async (keyHeader: string) => {
    const req = new Request("https://mogmine.test/api/v1/records/trades", { method: "POST", headers: { "Idempotency-Key": keyHeader } });
    const parsedKey = readIdempotencyKey(req);
    assert.ok(parsedKey.key && !parsedKey.error);
    const hash = await requestHash("POST /api/v1/records/trades", openDraft);
    const claim = await claimIdempotent(idempotency, { user_id: WHO.userId, token_id: WHO.tokenId, endpoint: "POST /api/v1/records/trades", idempotency_key: parsedKey.key, payload_hash: hash });
    if (!claim.claimed) {
      assert.equal(claim.existing?.payload_hash, hash);
      return { status: claim.existing!.status!, body: claim.existing!.response_body, replayed: true };
    }
    const res = await dispatchAgentRoute({ kind: "create", type: "trades", body: openDraft }, commands, WHO, { nowMs: NOW_OPEN_MS });
    await completeIdempotent(idempotency, WHO.userId, "POST /api/v1/records/trades", parsedKey.key, hash, res.status, res.body);
    return { status: res.status, body: res.body, replayed: false };
  };

  const firstCreate = await postCreateWithIdempotency("tue-create-1");
  const replayCreate = await postCreateWithIdempotency("tue-create-1");
  assert.equal(firstCreate.status, 201);
  assert.equal(firstCreate.replayed, false);
  assert.equal(replayCreate.status, 201);
  assert.equal(replayCreate.replayed, true);
  assert.deepEqual(replayCreate.body, firstCreate.body);
  const tradesAfterCreate = await commands.list("trades", { includeSamples: false });
  assert.equal(tradesAfterCreate.ok && tradesAfterCreate.value.length, 1);

  // Step 4: Verify stored record, deriveTrade, observeTrade, and buildMarks agree on open trade
  const openStored = (firstCreate.body as { data: Stored<TradeRecord> }).data;
  const openTrade = openStored.record;
  assert.equal(openTrade.r_size_cents, 30_000);
  assert.equal(tradePnl(openTrade), null);
  assert.equal(resultR(openTrade, resolveRSize(openTrade, [account])), null);
  const openBars = sessionBars.filter((b) => b.time >= Date.parse(ENTRY_ISO) && b.time <= NOW_OPEN_MS);
  const openDerived = deriveTrade(fromLegacy(openTrade));
  const openObserved = observeTrade(openDerived, openBars, 1);
  assert.equal(openDerived.status, "open");
  assert.equal(openDerived.pnl_cents, null);
  assert.equal(openDerived.r_multiple, null);
  assert.equal(openObserved.excursions, null);
  const openMarks = buildMarks(openDerived, openObserved, "1m", "medium", false, { candleTimes: openBars.map((b) => b.time) });
  const entryFlag = openMarks.find((m): m is FlagMark => m.kind === "flag" && m.shape === "arrow_up");
  assert.equal(entryFlag?.t, Date.parse(ENTRY_ISO));
  assert.equal(entryFlag?.price, 7000);
  assert.equal(openMarks.some((m) => m.kind === "zone" && m.layer === "actual"), false);
  assert.ok(openMarks.some((m): m is ZoneMark => m.kind === "zone" && m.layer === "plan" && m.tone === "risk"));

  // Step 5: Move stop to 7002.5 — initial_stop_price stays frozen, stop_path records move
  clockMs = NOW_CLOSE_MS;
  const stopMoveRes = await dispatchAgentRoute(
    { kind: "update", type: "trades", id: openTrade.id, body: addStopMovePatch(openTrade, 7002.5, STOP_MOVE_ISO) },
    commands, WHO, { expectedUpdatedAt: openStored.meta.updated_at, nowMs: NOW_CLOSE_MS },
  );
  assert.equal(stopMoveRes.status, 200);
  const movedStored = (stopMoveRes.body as { data: Stored<TradeRecord> }).data;
  assert.equal(movedStored.record.initial_stop_price, 6995);
  assert.equal(movedStored.record.initial_stop_set_at, ENTRY_ISO);
  assert.equal(movedStored.record.stop_loss_price, 7002.5);
  assert.deepEqual(movedStored.record.stop_moves, [{ price: 7002.5, time: STOP_MOVE_ISO }]);
  const movedDerived = deriveTrade(fromLegacy(movedStored.record));
  assert.equal(movedDerived.initial_stop?.price, 6995);
  assert.equal(movedDerived.stop_move_count, 1);
  assert.equal(movedDerived.stop_widened, false);
  assert.equal(movedDerived.stop_path.length, 2);
  assert.equal(movedDerived.stop_path[1].locked_profit, true);

  // Step 6: Close trade (+20 pts on 3 MES = +$300 = +1.0R) & reconcile all surfaces
  const closeBody = {
    ...closeTradePatch(movedStored.record, EXIT_ISO, 7020, "target"),
    checklist_state: movedStored.record.checklist_state.map((rule) => ({ ...rule, checked: true })),
    post_exit_notes: "Held cleanly through expansion into target.",
  };
  const closeRes = await dispatchAgentRoute(
    { kind: "update", type: "trades", id: openTrade.id, body: closeBody },
    commands, WHO, { expectedUpdatedAt: movedStored.meta.updated_at, nowMs: NOW_CLOSE_MS },
  );
  assert.equal(closeRes.status, 200);
  const closedStored = (closeRes.body as { data: Stored<TradeRecord> }).data;
  const closedTrade = closedStored.record;

  const closedCheck = await runTradeCheck({ kind: "stored", id: closedTrade.id }, { commands, loader: createCandleLoader({ provider, now: () => NOW_CLOSE_MS }), limitKey: WHO.tokenId, now: NOW_CLOSE_MS });
  assert.equal(closedCheck.ok, true);
  if (!closedCheck.ok) return;
  assert.equal(closedCheck.data.refusal, null);
  assert.deepEqual(closedCheck.data.warnings, []);
  assert.deepEqual(closedCheck.data.findings, []);
  assert.equal(closedCheck.data.evidence.hold_coverage, "complete");
  assert.ok(closedCheck.data.fills.every((f) => f.match === "stated" && f.fill_window.status === "plausible"));
  assert.ok(closedCheck.data.stop_moves.every((s) => s.ok));

  const tradeBars = sessionBars.filter((b) => b.time >= Date.parse(ENTRY_ISO) && b.time <= Date.parse(EXIT_ISO));
  const closedDerived = deriveTrade(fromLegacy(closedTrade));
  const closedObserved = observeTrade(closedDerived, tradeBars, 1);
  const directExcursions = excursions(closedTrade, tradeBars, 1);
  assert.equal(closedDerived.pnl_cents, 30_000);
  assert.equal(closedDerived.initial_risk_cents, 7_500);
  assert.equal(closedDerived.r_multiple, 4); // stop-width multiple != Account Result R (1.0)
  assert.equal(stopAtExit(closedDerived)?.price, 7002.5);
  assert.deepEqual(closedObserved.excursions, { ...directExcursions, basis: "all_fills" });
  assert.deepEqual(directExcursions, { maePrice: 6997, mfePrice: 7019, coverage: "complete", basis: "entry" });
  assert.equal(riskCents(closedTrade), 7_500);
  assert.equal(riskR(closedTrade, 30_000), 0.25);
  assert.equal(resultR(closedTrade, 30_000), 1);
  assert.equal(dayStats([closedTrade], { accounts: [account] }).gross, 300);
  assert.equal(dayStats([closedTrade], { accounts: [account] }).netR, 1);
  assert.equal(runningStats([closedTrade], NOW_CLOSE_ISO, { accounts: [account] }).overall.totalR, 1);
  assert.match(describeTrade(closedTrade, "UTC", false, { accounts: [account] }), /plus 1\.00 R/);

  const readDerivedRes = await dispatchAgentRoute({ kind: "read", type: "trades", id: closedTrade.id, includeDerived: true }, commands, WHO);
  assert.equal(readDerivedRes.status, 200);
  const apiDerived = (readDerivedRes.body as { data: { derived: TradeDerived } }).data.derived;
  assert.equal(apiDerived.pnl_cents, 30_000);
  assert.equal(apiDerived.result_r, 1);
  assert.equal(apiDerived.risk_cents, 7_500);
  assert.equal(apiDerived.risk_r, 0.25);
  assert.equal(apiDerived.r_size_cents, 30_000);

  // Step 7: Concurrent multi-device edit with If-Match / expectedUpdatedAt -> stale write gets 409 conflict
  const staleVersion = closedStored.meta.updated_at;
  const deviceBRes = await dispatchAgentRoute(
    { kind: "update", type: "trades", id: closedTrade.id, body: { note: "Device B confirmed clean exit." } },
    commands, WHO, { expectedUpdatedAt: staleVersion, nowMs: NOW_CLOSE_MS },
  );
  assert.equal(deviceBRes.status, 200);
  const deviceARes = await dispatchAgentRoute(
    { kind: "update", type: "trades", id: closedTrade.id, body: { note: "Device A stale overwrite" } },
    commands, WHO, { expectedUpdatedAt: staleVersion, nowMs: NOW_CLOSE_MS },
  );
  assert.equal(deviceARes.status, 409);
  assert.equal((deviceARes.body as { error: { code: string } }).error.code, "conflict");
  const latestRead = await commands.read("trades", closedTrade.id);
  assert.equal(latestRead.ok && latestRead.value.record.note, "Device B confirmed clean exit.");
  const latestTrade = latestRead.ok ? latestRead.value.record : closedTrade;

  // Step 8: Complete Daily Review linked to trade & plan, verify unified Tuesday session API
  const review = makeDailyReview({
    session_date: SESSION_DAY, account_id: account.id,
    trade_ids: proposeTradeIds([latestTrade], SESSION_DAY, account.id, { accounts: [account] }),
    plan_ids: proposePlanIds([plan], SESSION_DAY),
    points: [{ id: "pt-1", kind: "went_well", text: "Respected ONL level and trailed stop safely.", trade_id: latestTrade.id }],
    lesson: "Keep full target when structure confirms.", status: "done", recorded_at: NOW_CLOSE_ISO,
  });
  assert.equal((await commands.create("daily_reviews", review)).ok, true);

  const sessionModel = buildAgentSessionModel({
    date: SESSION_DAY, accountId: account.id, accounts: [account, replayAccount],
    trades: [latestTrade], plans: [plan], dailyReviews: [review], moods: [], calls: [],
    playbooks: [...PLAYBOOK_SEEDS], prefs: DEFAULT_PREFS,
    sessionCoverage: { session_date: SESSION_DAY, status: "complete" }, nowMs: NOW_CLOSE_MS,
  });
  assert.equal(sessionModel.ok, true);
  if (!sessionModel.ok) return;
  assert.equal(sessionModel.value.session_date, SESSION_DAY);
  assert.equal(sessionModel.value.summary.plan.state, "planned");
  assert.equal(sessionModel.value.summary.review.state, "done");
  assert.equal(sessionModel.value.summary.counts.real, 1);
  assert.equal(sessionModel.value.trades[0].derived.result_r, 1);
  assert.equal(sessionModel.value.daily_review?.id, review.id);

  __resetAgentSessionCache();
  const { token } = generateAgentToken();
  const sessionHttpRes = await handleAgentSessionRoute(
    new Request(`https://mogmine.test/api/v1/session?date=${SESSION_DAY}&account_id=${account.id}`, { headers: { Authorization: `Bearer ${token}` } }),
    { deps: makeMockAgentDeps(() => NOW_CLOSE_MS), commands, archiveStatus: null, sessionCoverage: { session_date: SESSION_DAY, status: "complete" }, now: () => NOW_CLOSE_MS },
  );
  assert.equal(sessionHttpRes.status, 200);
  const sessionHttpJson = (await sessionHttpRes.json()) as { ok: boolean; data: AgentSessionPayload };
  assert.equal(sessionHttpJson.ok, true);
  assert.equal(sessionHttpJson.data.summary.review.state, "done");
  assert.equal(sessionHttpJson.data.plans[0].id, plan.id);
  assert.equal(sessionHttpJson.data.trades[0].id, latestTrade.id);
  __resetAgentSessionCache();

  // Step 9: Shielded Trade Card — hero R matches journal R while dollars & size stay masked
  const card = shareCardContent(latestTrade, "UTC", true, { accounts: [account] });
  assert.equal(card.heroResult, formatR(1));
  assert.equal(card.outcome, "+1.0R");
  assert.equal(card.outcomeDetail, "+20.00 pts");
  assert.equal(/\$|300|3 contract/i.test(JSON.stringify([card.direction, card.outcome, card.outcomeDetail, card.heroResult])), false);

  // Step 10: Playbook Lab with replay & sample trades present — real stats isolated
  const replayTrade = normalizeTrade({
    id: "trade-replay-1", account_id: replayAccount.id, symbol: "MES", direction: "LONG", status: "closed",
    entry_time: ENTRY_ISO, exit_time: EXIT_ISO, entry_price: 7000, exit_price: 6990,
    initial_stop_price: 6995, initial_stop_set_at: ENTRY_ISO, stop_loss_price: 6995,
    quantity: 2, playbook_id: "orb-reclaim", r_size_cents: 30_000,
  });
  const sampleTrade = normalizeTrade({
    id: "trade-sample-1", account_id: account.id, symbol: "MES", direction: "SHORT", status: "closed",
    entry_time: ENTRY_ISO, exit_time: EXIT_ISO, entry_price: 7000, exit_price: 7010,
    initial_stop_price: 7005, initial_stop_set_at: ENTRY_ISO, stop_loss_price: 7005,
    quantity: 1, playbook_id: "orb-reclaim", is_sample: true, r_size_cents: 30_000,
  });
  const lab = labView(PLAYBOOK_SEEDS, { setup: SETUP_TAGS, execution: EXECUTION_TAGS }, [latestTrade, replayTrade, sampleTrade], {
    includeSamples: false, now: NOW_CLOSE_MS, accounts: [account, replayAccount],
    rOf: (trade) => resultR(trade, resolveRSize(trade, [account, replayAccount])),
  });
  assert.equal(lab.counts.trades, 1);
  const orbFacet = lab.playbooks.find((p) => p.playbookId === "orb-reclaim");
  assert.ok(orbFacet);
  assert.equal(orbFacet.n, 1);
  assert.equal(orbFacet.closedCount, 1);
  assert.equal(orbFacet.shape.wins, 1);
  assert.equal(orbFacet.shape.losses, 0);
  assert.deepEqual(orbFacet.examples.map((e) => e.tradeId), [latestTrade.id]);
  assert.equal(orbFacet.setupTags[0]?.tag, "Opening Drive");
  const stats = runningStats([latestTrade, replayTrade, sampleTrade], NOW_CLOSE_ISO, { accounts: [account, replayAccount] });
  assert.equal(stats.overall.tradeCount, 1);
  assert.equal(stats.overall.totalR, 1);

  // Step 11: Export full journal backup and restore onto fresh device with zero data loss
  const [exTrades, exAccounts, exPlaybooks, exPlans, exReviews, exPrefs] = await Promise.all([
    commands.list("trades", { includeSamples: false }),
    commands.list("accounts", { includeArchived: true, includeSamples: false }),
    commands.list("playbooks", { includeArchived: true, includeSamples: false }),
    commands.list("plans", { includeArchived: true, includeSamples: false }),
    commands.list("daily_reviews", { includeArchived: false, includeSamples: false }),
    commands.readSingleton("prefs"),
  ]);
  assert.ok(exTrades.ok && exAccounts.ok && exPlaybooks.ok && exPlans.ok && exReviews.ok && exPrefs.ok);
  const backup = buildBackup(exTrades.value, exPrefs.value?.record, undefined, { accounts: exAccounts.value, checks: [] }, undefined, exPlaybooks.value, exPlans.value, undefined, undefined, exReviews.value);
  const parsed = parseBackupFile(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const freshAdapter = createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore() });
  assert.equal((await freshAdapter.repositories.accounts.replaceAll(DEFAULT_OWNER_USER_ID, parsed.accounts!.accounts)).ok, true);
  assert.equal((await freshAdapter.repositories.playbooks.replaceAll(DEFAULT_OWNER_USER_ID, parsed.playbooks!)).ok, true);
  assert.equal((await freshAdapter.repositories.plans.replaceAll(DEFAULT_OWNER_USER_ID, parsed.plans!)).ok, true);
  assert.equal((await freshAdapter.repositories.trades.replaceAll(DEFAULT_OWNER_USER_ID, parsed.trades)).ok, true);
  assert.equal((await freshAdapter.repositories.daily_reviews.replaceAll(DEFAULT_OWNER_USER_ID, parsed.daily_reviews!)).ok, true);
  assert.equal((await freshAdapter.repositories.prefs.put(DEFAULT_OWNER_USER_ID, parsed.prefs as typeof DEFAULT_PREFS)).ok, true);
  assert.equal((await freshAdapter.repositories.candles.put(candleCacheKey(latestTrade), tradeBars)).ok, true);

  const freshCommands = createJournalCommands(freshAdapter.repositories, DEFAULT_OWNER_USER_ID);
  const [reTrade, reAcct, rePlan, reReview, rePlaybooks, reCandles] = await Promise.all([
    freshCommands.read("trades", latestTrade.id),
    freshCommands.read("accounts", account.id),
    freshCommands.read("plans", plan.id),
    freshCommands.read("daily_reviews", review.id),
    freshCommands.list("playbooks", { includeArchived: true }),
    freshAdapter.repositories.candles.get(candleCacheKey(latestTrade)),
  ]);
  assert.ok(reTrade.ok && reAcct.ok && rePlan.ok && reReview.ok && rePlaybooks.ok && reCandles.ok);
  assert.equal(reAcct.value.record.r_size_cents, 30_000);
  assert.equal(reTrade.value.record.initial_stop_price, 6995);
  assert.equal(reTrade.value.record.stop_loss_price, 7002.5);
  assert.deepEqual(reTrade.value.record.stop_moves, [{ price: 7002.5, time: STOP_MOVE_ISO }]);
  assert.equal(resultR(reTrade.value.record, resolveRSize(reTrade.value.record, [reAcct.value.record])), 1);
  assert.equal(rePlan.value.record.levels[0].price, 6998);
  assert.equal(rePlan.value.record.bias, "bullish");
  assert.equal(reReview.value.record.status, "done");
  assert.deepEqual(reReview.value.record.trade_ids, [latestTrade.id]);
  assert.deepEqual(reReview.value.record.plan_ids, [plan.id]);
  assert.equal(rePlaybooks.value.length, PLAYBOOK_SEEDS.length);
  assert.equal(reCandles.value?.length, tradeBars.length);
  assert.equal(sessionDate(reTrade.value.record.entry_time), SESSION_DAY);
});
