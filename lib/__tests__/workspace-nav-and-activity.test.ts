import assert from "node:assert/strict";
import { test } from "node:test";
import { agentActivityNotices } from "../agent-activity-notice.ts";
import type { AgentActivityTrade, AgentActivityAccount } from "../agent-activity-notice.ts";
import { resolveAccountViewDetailed, toggleAccountInView } from "../account-view.ts";
import { resolveWorkspaceViews, sanitize } from "../prefs-sanitize.ts";
import { resolveActiveWriteAccount } from "../workspace-state.ts";

const accounts = [
  { id: "eval", name: "Eval 50K — #02", mode: "eval" },
  { id: "replay", name: "Campaign", mode: "replay" },
  { id: "old", name: "Archived", mode: "live", archived: true },
] as const satisfies readonly (AgentActivityAccount & { archived?: boolean })[];

function agentTrade(id: string, account_id: string | null): AgentActivityTrade {
  return { id, account_id, created_by: { actor: "agent", at: "2026-11-29T20:00:00Z" } };
}

test("notices group unseen agent-created trades by account and deduplicate arrivals", () => {
  const seen = new Set(["seen"]);
  const trades = [
    agentTrade("practice", "replay"), agentTrade("first", "eval"), agentTrade("second", "eval"),
    agentTrade("first", "eval"), agentTrade("seen", "eval"),
    { ...agentTrade("sample", "eval"), is_sample: true },
    { id: "human", account_id: "eval", created_by: { actor: "user" } },
    { id: "manual", account_id: "eval" },
  ];
  assert.deepEqual(agentActivityNotices(trades, accounts, seen), [
    { accountId: "replay", accountLabel: "Campaign", workspace: "practice", tradeIds: ["practice"] },
    { accountId: "eval", accountLabel: "Eval 50K — #02", workspace: "trading", tradeIds: ["first", "second"] },
  ]);
  assert.deepEqual([...seen], ["seen"]);
  assert.deepEqual(agentActivityNotices(trades, accounts, new Set(["seen", "practice", "first", "second"])), []);
});

test("missing and unassigned accounts never infer a workspace", () => {
  const notices = agentActivityNotices(
    [agentTrade("lost", "deleted"), agentTrade("free", null), agentTrade("history", "old")], accounts, new Set(),
  );
  assert.deepEqual(notices, [
    { accountId: "deleted", accountLabel: "Unavailable account", workspace: null, tradeIds: ["lost"] },
    { accountId: null, accountLabel: "Unassigned", workspace: null, tradeIds: ["free"] },
    { accountId: "old", accountLabel: "Archived", workspace: "trading", tradeIds: ["history"] },
  ]);
});

test("workspace navigation preserves read views and explicit recording targets", () => {
  const trading = sanitize({ accountView: ["eval"], writeAccountByWorkspace: { trading: "eval", practice: "replay" } });
  const practice = sanitize({ ...trading, activeWorkspace: "practice" });
  const lab = sanitize({ ...practice, activeWorkspace: "lab" });
  assert.equal(practice.accountView, "practice");
  assert.deepEqual(lab.accountView, []);
  assert.deepEqual(resolveWorkspaceViews(lab), { trading: ["eval"], practice: "practice" });
  assert.deepEqual(lab.writeAccountByWorkspace, trading.writeAccountByWorkspace);
  assert.equal(resolveActiveWriteAccount("lab", lab.writeAccountByWorkspace, accounts), null);
});

test("explicit empty and unavailable read selections leave recording independent", () => {
  const prefs = sanitize({
    activeWorkspace: "trading",
    viewByWorkspace: { trading: ["missing", "old"], practice: "practice" },
    writeAccountByWorkspace: { trading: "eval", practice: null },
  });
  const resolved = resolveAccountViewDetailed(resolveWorkspaceViews(prefs).trading, accounts);
  assert.deepEqual(resolved.droppedIds, ["missing"]);
  assert.deepEqual([...resolved.ids ?? []], ["old"]);
  const next = sanitize({ ...prefs, viewByWorkspace: {
    ...resolveWorkspaceViews(prefs), trading: toggleAccountInView(["old"], "old", accounts),
  } });
  assert.deepEqual(next.accountView, []);
  assert.equal(next.activeWorkspace, "trading");
  assert.equal(resolveActiveWriteAccount("trading", next.writeAccountByWorkspace, accounts)?.id, "eval");
});
