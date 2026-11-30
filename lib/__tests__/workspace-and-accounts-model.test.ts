import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accountClassificationBadges, accountEnvironment, accountMode, accountPurpose, isPracticeAccount,
  isReplayAccount, makeAccount, sanitizeAccounts,
} from "../accounts.ts";
import {
  filterToAccountView, primaryViewAccount, resolveAccountView, resolveAccountViewDetailed,
  sanitizeAccountView, splitTradesByEnvironment, toggleAccountInView, viewIncludesReplay,
} from "../account-view.ts";
import { resolveWorkspaceViews, sanitize, sanitizePrefs } from "../prefs-sanitize.ts";
import { DEFAULT_WORKSPACE_RESUME, resolveActiveWriteAccount, resolveLandingDecision } from "../workspace-state.ts";
import type { WorkspaceResumeState } from "../workspace-state.ts";
import type { TradeRecord } from "../trades.ts";

const now = "2026-11-29T16:00:00Z";
const input = { name: "SIM Eval 50K", starting_balance_cents: 5_000_000, now };
const trading = makeAccount({ ...input, id: "eval", mode: "eval" });
const practice = makeAccount({ ...input, id: "replay", environment: "practice", purpose: "practice", simulated_rules_kind: "eval" });
const archived = makeAccount({ ...input, id: "archived", environment: "practice", lifecycle: "archived" });
const completed = makeAccount({ ...input, id: "completed", environment: "practice", lifecycle: "completed" });
const accounts = [trading, practice, archived, completed];
const trade = (account_id: string | null): TradeRecord => ({ account_id, entry_time: now, is_sample: false }) as TradeRecord;

test("legacy classification depends only on mode and remains editable after hydration", () => {
  const legacy = [undefined, "eval", "sim", "live", "replay", "invalid"];
  const rows = sanitizeAccounts(legacy.map((mode) => ({ ...trading, mode, name: "Practice funded sim" })));
  assert.deepEqual(rows.map(accountEnvironment), ["trading", "trading", "trading", "trading", "practice", "trading"]);
  assert.deepEqual(rows.map(accountPurpose), ["eval", "eval", "sim", "personal", "practice", "eval"]);
  assert.ok(rows.every((row) => row.environment === undefined && row.lifecycle === undefined));
  assert.equal(accountEnvironment({ ...rows[0], mode: "replay" }), "practice");
  assert.equal(accountEnvironment({ mode: "replay", environment: "invalid" }), "practice");
  assert.equal(accountEnvironment(null), "trading");
});

test("explicit account fields normalize legacy flags and preserve orthogonal metadata", () => {
  const [campaign, funded, invalid, completedArchive] = sanitizeAccounts([
    { ...practice, mode: "live", playbook_ids: ["p1", "", "p1", 12], target_reps: 100, target_sessions: null },
    { ...practice, environment: "trading", purpose: "funded", simulated_rules_kind: "none", archived: false },
    { ...trading, environment: "invalid", purpose: "invalid", simulated_rules_kind: "invalid", lifecycle: "invalid", target_reps: -1 },
    { ...completed, archived: true },
  ]);
  assert.deepEqual(campaign, { ...practice, playbook_ids: ["p1"], target_reps: 100, target_sessions: null });
  assert.equal(accountMode(campaign), "replay");
  assert.ok(isPracticeAccount(campaign) && isReplayAccount(campaign));
  assert.deepEqual(accountClassificationBadges(campaign), ["Practice", "Eval"]);
  assert.equal(accountMode(funded), "live");
  assert.equal(accountPurpose(funded), "funded");
  assert.deepEqual(accountClassificationBadges(funded), ["Trading", "Funded"]);
  assert.deepEqual(invalid, trading);
  assert.equal(archived.archived, true);
  assert.deepEqual(sanitizeAccounts([{ ...archived, archived: false }]), [archived]);
  assert.equal(completedArchive.lifecycle, "completed");
  assert.equal(completedArchive.archived, true);
});

test("read filters split known environments and isolate unknown accounts", () => {
  const [live, replay, history, unassigned, missing] = [trade("eval"), trade("replay"), trade("archived"), trade(null), trade("gone")];
  const trades = [live, replay, history, unassigned, missing];
  assert.deepEqual(splitTradesByEnvironment(trades, accounts), {
    trading: [live], practice: [replay, history], unassigned: [unassigned, missing],
  });
  assert.deepEqual(filterToAccountView(trades, accounts, "real"), [live, unassigned]);
  assert.deepEqual(filterToAccountView(trades, accounts, "practice"), [replay, history]);
  assert.deepEqual(filterToAccountView(trades, accounts, "all"), trades);
  assert.deepEqual(filterToAccountView(trades, accounts, ["eval", "replay"]), [live, replay]);
  assert.equal(viewIncludesReplay("practice", accounts), true);
});

test("missing and cleared scopes stay empty while archived choices retain history", () => {
  assert.deepEqual(resolveAccountViewDetailed(["gone", "archived", "gone"], accounts), {
    kind: "some", ids: new Set(["archived"]), droppedIds: ["gone"], allCleared: false,
  });
  assert.deepEqual(resolveAccountViewDetailed(["gone"], accounts), {
    kind: "some", ids: new Set(), droppedIds: ["gone"], allCleared: true,
  });
  assert.deepEqual(resolveAccountView(["gone"], accounts), { kind: "some", ids: new Set() });
  assert.deepEqual(filterToAccountView([trade("eval")], accounts, ["gone"]), []);
  assert.deepEqual(sanitizeAccountView(["", 3]), []);
  assert.deepEqual(sanitizeAccountView([]), []);
  assert.deepEqual(toggleAccountInView(["replay"], "replay", accounts), []);
  assert.equal(primaryViewAccount(["archived"], accounts, []), archived);
  assert.equal(primaryViewAccount(["gone"], accounts, []), null);
  assert.equal(primaryViewAccount("real", [practice], [trade("replay")]), null);
  assert.equal(primaryViewAccount("practice", [trading], [trade("eval")]), null);
  assert.equal(primaryViewAccount("practice", accounts, [trade("replay")]), practice);
});

test("legacy prefs accept successive picker patches and never infer a write account", () => {
  const initial = sanitizePrefs(null);
  assert.equal(initial.activeWorkspace, "trading");
  assert.deepEqual(resolveWorkspaceViews(initial), { trading: "real", practice: "practice" });
  const legacy = sanitizePrefs({ accountView: ["eval"] });
  assert.deepEqual(resolveWorkspaceViews(legacy), { trading: ["eval"], practice: "practice" });
  const changed = sanitize({ ...legacy, accountView: ["eval", "replay"] });
  assert.deepEqual(changed.accountView, ["eval", "replay"]);
  assert.deepEqual(changed.writeAccountByWorkspace, { trading: null, practice: null });
  const switched = sanitize({ ...changed, activeWorkspace: "practice" });
  assert.deepEqual(switched.viewByWorkspace, { trading: ["eval", "replay"], practice: "practice" });
  assert.equal(switched.accountView, "practice");
  assert.deepEqual(sanitizePrefs(JSON.parse(JSON.stringify(changed))), changed);
});

test("workspace prefs round-trip independent views, write targets and resume pointers", () => {
  const workspaceResume = {
    lastWorkspace: "practice",
    practice: { accountId: "replay", sessionId: "s1", marketDate: "2026-10-14", cursorTime: now },
    lab: { projectId: "p1", recipeId: "r1", runId: "test", tab: "results" },
  };
  const prefs = sanitizePrefs({
    accountView: "real", workspaceResume,
    viewByWorkspace: { trading: ["eval", "gone"], practice: ["replay"] },
    writeAccountByWorkspace: { trading: "eval", practice: "replay" },
  });
  assert.equal(prefs.activeWorkspace, "practice");
  assert.deepEqual(prefs.accountView, ["replay"]);
  assert.deepEqual(prefs.workspaceResume, workspaceResume);
  assert.deepEqual(sanitizePrefs(JSON.parse(JSON.stringify(prefs))), prefs);
  const changed = sanitize({ ...prefs, activeWorkspace: "trading", viewByWorkspace: { trading: [], practice: "practice" } });
  assert.deepEqual(changed.accountView, []);
  assert.deepEqual(changed.workspaceResume, { ...workspaceResume, lastWorkspace: "trading" });
  assert.deepEqual(changed.writeAccountByWorkspace, prefs.writeAccountByWorkspace);
  assert.equal(resolveActiveWriteAccount("trading", changed.writeAccountByWorkspace, accounts), trading);
  assert.deepEqual(sanitize({ ...changed, activeWorkspace: "lab" }).accountView, []);
});

test("malformed workspace prefs sanitize each field independently", () => {
  const prefs = sanitizePrefs({
    activeWorkspace: "unknown", viewByWorkspace: { trading: [], practice: 9 },
    writeAccountByWorkspace: { trading: [], practice: "   " },
    workspaceResume: { lastWorkspace: "lab", practice: [], lab: { projectId: "p1", tab: true } },
  });
  assert.equal(prefs.activeWorkspace, "lab");
  assert.deepEqual(prefs.viewByWorkspace, { trading: [], practice: "practice" });
  assert.deepEqual(prefs.writeAccountByWorkspace, { trading: null, practice: null });
  assert.deepEqual(prefs.workspaceResume, {
    ...DEFAULT_WORKSPACE_RESUME, lastWorkspace: "lab", lab: { ...DEFAULT_WORKSPACE_RESUME.lab, projectId: "p1" },
  });
});

test("write resolution rejects unset, missing, wrong-environment and inactive accounts", () => {
  const valid = { trading: "eval", practice: "replay" };
  assert.equal(resolveActiveWriteAccount("practice", valid, accounts), practice);
  assert.equal(resolveActiveWriteAccount("lab", valid, accounts), null);
  assert.equal(resolveActiveWriteAccount("trading", { ...valid, trading: "replay" }, accounts), null);
  for (const id of ["eval", "archived", "completed", "gone", null]) {
    assert.equal(resolveActiveWriteAccount("practice", { ...valid, practice: id }, accounts), null);
  }
  assert.equal(resolveActiveWriteAccount("trading", undefined, accounts), null);
});

test("landing restores journal intent, rejects unavailable practice resume and prioritizes explicit Today", () => {
  const resume: WorkspaceResumeState = {
    ...DEFAULT_WORKSPACE_RESUME, lastWorkspace: "practice",
    practice: { accountId: "replay", sessionId: "s1", marketDate: "2026-10-14", cursorTime: now },
  };
  const saved = { hasPriorLaunch: true, resume, accounts };
  const today = { workspace: "trading", screen: "today" };
  assert.deepEqual(resolveLandingDecision({ ...saved, hasPriorLaunch: false }), today);
  assert.deepEqual(resolveLandingDecision({ ...saved, explicitToday: true }), today);
  assert.deepEqual(resolveLandingDecision(saved), { workspace: "practice", screen: "session", resume: resume.practice });
  for (const accountId of ["archived", "gone", "eval", null]) {
    assert.deepEqual(resolveLandingDecision({ ...saved, resume: { ...resume, practice: { ...resume.practice, accountId } } }),
      { workspace: "practice", screen: "account-directory" });
  }
  const lab = { projectId: "p", recipeId: "r", runId: "run", tab: "validation" };
  assert.deepEqual(resolveLandingDecision({ ...saved, resume: { ...resume, lastWorkspace: "lab", lab } }),
    { workspace: "lab", screen: "projects", resume: lab });
});
