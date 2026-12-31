import test from "node:test";
import assert from "node:assert/strict";
import { buildResearchRunPlan, computeDefaultHoldoutSplit, freezeRecipeForValidation, setHoldoutMode, validateHoldoutRun } from "../strategy-lab/holdout.ts";
import {
  createStrategyLabRemoteRepo, loadLocalRuns, RUN_STORE_LIMIT, toPersistedRun, type LabQueryLike,
  type LabSupabaseClientLike, type PersistedRun, type RunStorage,
} from "../strategy-lab/persistence.ts";
import { validateRecipe } from "../strategy-lab/recipe.ts";
import { researchGovernanceLines } from "../strategy-lab/results-view.ts";
import { recipeFingerprint, recipeRulesHash, runRecipe } from "../strategy-lab/runner.ts";
import {
  countEntry, countSearch, FIRST_OPEN_SEARCH, loadSearchStore, saveSearchStore, startOpenSearch, type RunCountEntry,
} from "../strategy-lab/search-count.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import type { Recipe, RunResult } from "../strategy-lab/types.ts";
import { countRecipeSearch, saveRunAndCount } from "../strategy-lab/use-lab-persistence.ts";

// Invented recipes and invented bars only. No network.

function recipe(id: string, changes: Record<string, unknown> = {}): Recipe {
  const checked = validateRecipe({
    schema: "mogmine.strategy-recipe.v1", id, version: 1, name: id, playbookId: null, symbol: "MES", side: "long",
    window: { startEt: "09:31", endEt: "10:30" },
    trigger: { all: [{ skill: "levelMap", params: { level: "pdl_globex", toleranceTicks: 2 }, out: "touch", op: "==", value: true }] },
    entry: { at: "trigger-close" }, stop: { type: "points", points: 4 }, target: { type: "points", points: 8 },
    maxHoldMinutes: 90, flatAtEt: "15:59", sizing: { mode: "risk-r", riskR: 0.25 }, account: { accountId: null },
    slippageTicks: { stop: 1, market: 1 }, dedupe: { maxPerSession: 1, cooldownMinutes: 60, oneAtATime: true },
    sliceBy: [], measure: {}, ...changes,
  });
  if (!checked.ok) throw new Error(JSON.stringify(checked.errors));
  return checked.recipe;
}

const start = Date.parse("2026-11-24T14:30:00Z");
const series = buildBarSeries("MES", Array.from({ length: 30 }, (_, i) => ({ time: start + i * 60_000, open: 5900, high: 5901, low: 5899, close: 5900, volume: 100 })));

function memoryStorage(): RunStorage {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
}

type Row = Record<string, unknown> & { id: string };
/** One user's runs table that really orders, filters by `gte` and caps each page, as the server does. */
function fakeServer(cap = 1000) {
  const rows = new Map<string, Row>();
  const state = { failOnPage: 0, pages: 0 };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "user-1" } } } }) },
    from: () => {
      let from = ""; let limit = Infinity; let upserted = false;
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, order: () => query,
        gte: (_column: string, value: string) => { from = value; return query; },
        limit: (n: number) => { limit = n; return query; },
        upsert: (row: Row) => { rows.set(row.id, row); upserted = true; return query; },
        then: (resolve: (value: unknown) => unknown) => {
          if (!upserted) state.pages += 1;
          if (!upserted && state.pages === state.failOnPage) return Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } }).then(resolve);
          const data = [...rows.values()].filter((row) => row.id >= from).sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, Math.min(limit, cap)).map((row) => ({ ...row, research: (row.summary as RunResult).data.research }));
          return Promise.resolve({ data, error: null }).then(resolve);
        },
      };
      return query as unknown as LabQueryLike;
    },
  } as unknown as LabSupabaseClientLike;
  return { rows, state, repo: createStrategyLabRemoteRepo({ client }) };
}
type Server = ReturnType<typeof fakeServer>;

let made = 0;
/** The same steps the workspace takes: count, run, save here, save on the server. */
async function runOnce(r: Recipe, storage: RunStorage, server: Server, projectId: string | null = null, sync = true) {
  const search = await countRecipeSearch(r, projectId, [r], storage, server.repo);
  const plan = { ...buildResearchRunPlan(computeDefaultHoldoutSplit(["2026-11-24"]), recipeFingerprint(r), search.priorRuns), search };
  const result = runRecipe(r, series, { rSizeUsd: 300, research: plan });
  made += 1;
  const run = toPersistedRun(result, { id: `run-${String(made).padStart(5, "0")}`, createdAt: start + made * 1000 });
  assert.ok(run);
  assert.ok(saveRunAndCount(storage, run).ok);
  if (sync) assert.ok((await server.repo.putRun(run)).ok);
  const research = run.summary.data.research!;
  return { ideas: research.ideasTried, runs: research.trialCount, family: research.familyId, complete: research.countComplete, result, run };
}
const pick = (r: { ideas?: number; runs?: number }) => [r.ideas, r.runs];

test("copies, renames and reruns add runs, only new rules add ideas", async () => {
  const storage = memoryStorage(); const server = fakeServer();
  assert.deepEqual(pick(await runOnce(recipe("mark-1"), storage, server)), [1, 1]);
  assert.deepEqual(pick(await runOnce(recipe("mark-2"), storage, server)), [1, 2]);
  assert.deepEqual(pick(await runOnce(recipe("mark-2", { name: "VWAP reclaim v2", notes: "renamed", version: 2 }), storage, server)), [1, 3]);
  assert.deepEqual(pick(await runOnce(recipe("mark-1"), storage, server)), [1, 4]);
  const other = await runOnce(recipe("mark-3", { stop: { type: "points", points: 5 } }), storage, server);
  assert.deepEqual(pick(other), [2, 5]);
  assert.match(researchGovernanceLines(other.result.data)[0], /2 ideas tried, 5 runs in this search ·/);

  saveSearchStore(storage, startOpenSearch(loadSearchStore(storage), 1000));
  assert.deepEqual(pick(await runOnce(recipe("short-1", { side: "short" }), storage, server)), [1, 1]);
  assert.deepEqual(pick(await runOnce(recipe("mark-1"), storage, server)), [2, 6], "a recipe that ran stays in its first search");
});

test("the rules hash ignores labels and key order but sees every rule", () => {
  const base = recipe("a");
  const hash = recipeRulesHash(base);
  assert.equal(recipeRulesHash({ ...base, id: "b", version: 9, name: "x", notes: "y", playbookId: "p", account: { accountId: "z" } }), hash);
  const reordered = { ...base, trigger: { all: [{ value: true, op: "==", out: "touch", params: { toleranceTicks: 2, level: "pdl_globex" }, skill: "levelMap" }] } } as unknown as Recipe;
  assert.equal(recipeRulesHash(reordered), hash);
  for (const change of [{ side: "short" }, { maxHoldMinutes: 30 }, { target: { type: "rr", multiple: 2 } }, { slippageTicks: { stop: 2, market: 1 } }, { window: { startEt: "09:31", endEt: "11:00" } }]) {
    assert.notEqual(recipeRulesHash(recipe("a", change)), hash, JSON.stringify(change));
  }
});

test("counts continue past the local cap with sync off", async () => {
  const storage = memoryStorage();
  const off = { repo: { ...fakeServer().repo, listRunCounts: async () => ({ ok: false as const, error: { code: "unavailable" as const, message: "off" } }) } } as unknown as Server;
  let last;
  for (let i = 0; i < RUN_STORE_LIMIT + 5; i += 1) last = await runOnce(recipe(`local-${i}`), storage, off, null, false);
  assert.equal(loadLocalRuns(storage).length, RUN_STORE_LIMIT);
  assert.deepEqual([...pick(last!), last!.complete], [1, RUN_STORE_LIMIT + 5, false]);
  assert.match(researchGovernanceLines(last!.result.data)[0], /this device only/);
});

test("a fresh device counts every saved run across pages the server cuts short", async () => {
  const server = fakeServer(50);
  const first = await runOnce(recipe("seed"), memoryStorage(), server);
  for (let i = 0; i < 129; i += 1) server.rows.set(`zz-${i}`, { ...server.rows.get(first.run.id)!, id: `zz-${i}` });
  assert.deepEqual(pick(await runOnce(recipe("next"), memoryStorage(), server)), [1, 131]);

  server.state.failOnPage = server.state.pages + 2;
  const failed = await server.repo.listRunCounts();
  assert.equal(failed.ok, false, "a failure on page two is not a partial count");
});

test("two devices union by run id and share the newest open search", async () => {
  const server = fakeServer(); const phone = memoryStorage(); const desk = memoryStorage();
  await runOnce(recipe("p-1"), phone, server);
  assert.deepEqual(pick(await runOnce(recipe("d-1"), desk, server)), [1, 2]);
  assert.deepEqual(pick(await runOnce(recipe("p-2"), phone, server)), [1, 3]);
  saveSearchStore(phone, startOpenSearch(loadSearchStore(phone), 5000));
  await runOnce(recipe("p-3"), phone, server);
  const joined = await runOnce(recipe("d-2"), desk, server);
  assert.deepEqual([joined.family, ...pick(joined)], ["open:5000", 1, 2]);
  assert.equal((await runOnce(recipe("d-3"), desk, server, "project-1")).family, "project-1");
});

test("a slow server does not hold up a run", async () => {
  const never = { listRunCounts: () => new Promise<never>(() => {}) };
  const count = await countRecipeSearch(recipe("slow"), null, [], memoryStorage(), never, 5);
  assert.deepEqual(count, { familyId: FIRST_OPEN_SEARCH, priorRuns: 0, priorRules: [], complete: false });
});

test("runs saved before searches existed still count, and unchanged rules are not a second idea", () => {
  const r = recipe("old");
  const legacy = (runId: string, trialCount: number) => countEntry(runId, "old", { recipeHash: recipeFingerprint(r), trialCount }) as RunCountEntry;
  assert.equal(legacy("a", 1).familyId, "legacy:old");
  assert.equal(countEntry("a", "old", undefined)?.rulesHash, "unknown");
  const store = { open: FIRST_OPEN_SEARCH, entries: [legacy("a", 6), legacy("b", 7)] };
  const count = countSearch(store, "old", null, { complete: true, rulesByRecipeHash: new Map([[recipeFingerprint(r), recipeRulesHash(r)]]) });
  assert.deepEqual(count, { familyId: FIRST_OPEN_SEARCH, priorRuns: 7, priorRules: [recipeRulesHash(r)], complete: true });
  assert.equal(countSearch(store, "new", null, { complete: true }).priorRuns, 0, "another recipe's old runs stay out until it joins");
});

test("a legacy run has no new fields and keeps its old label", () => {
  const result = runRecipe(recipe("plain"), series, { rSizeUsd: 300, research: { priorTrialCount: 2 } });
  assert.equal("familyId" in result.data.research!, false);
  assert.match(researchGovernanceLines(result.data)[0], /trial 3 ·/);
  const saved = toPersistedRun(result, { id: "x", createdAt: start }) as PersistedRun;
  assert.equal("familyId" in saved.summary.data.research!, false);
});

test("a frozen recipe stays frozen while its search grows", async () => {
  const r = recipe("frozen"); const hash = recipeFingerprint(r);
  assert.equal(hash, "9e315e53");
  const split = setHoldoutMode(freezeRecipeForValidation(computeDefaultHoldoutSplit(["2026-11-20", "2026-11-21", "2026-11-23", "2026-11-24"]), hash), "validation");
  await runOnce(r, memoryStorage(), fakeServer(), "project-1");
  assert.equal(recipeFingerprint(r), hash);
  const plan = buildResearchRunPlan(split, recipeFingerprint(r), 4);
  assert.equal(plan.mode, "validation");
  assert.equal(validateHoldoutRun({ ...split, mode: "validation", recipeHash: recipeFingerprint(r) }).allowed, true);
});

test("a damaged device list starts empty instead of failing", () => {
  const storage = memoryStorage();
  storage.setItem("mogmine-strategy-lab-searches-v1", "{oops");
  assert.deepEqual(loadSearchStore(storage), { open: FIRST_OPEN_SEARCH, entries: [] });
  assert.equal(saveSearchStore({ getItem: () => null, setItem: () => { throw new Error("full"); } }, loadSearchStore(storage)), false);
});
