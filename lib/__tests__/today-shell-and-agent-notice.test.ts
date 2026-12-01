import { describe, it } from "node:test";
import assert from "node:assert";
import { scopedAgentActivityNotices } from "../agent-activity-notice.ts";

describe("scopedAgentActivityNotices workspace scoping", () => {
  const accounts = [
    { id: "acc-trading", name: "Apex 50k", mode: "eval" as const, environment: "trading" as const },
    { id: "acc-practice", name: "Practice 1", mode: "replay" as const, environment: "practice" as const },
  ];

  const trades = [
    { id: "t-1", account_id: "acc-trading", is_sample: false, created_by: { actor: "agent", at: "2026-12-01T00:00:00Z" } },
    { id: "t-2", account_id: "acc-practice", is_sample: false, created_by: { actor: "agent", at: "2026-12-01T00:00:00Z" } },
  ];

  it("filters out practice agent trades from trading workspace notices", () => {
    const seen = new Set<string>();
    const res = scopedAgentActivityNotices(trades, accounts, seen, "trading");
    assert.strictEqual(res.notices.length, 1);
    assert.strictEqual(res.notices[0].accountId, "acc-trading");
    assert.strictEqual(res.otherWorkspaceCount, 1);
  });

  it("filters out trading agent trades from practice workspace notices", () => {
    const seen = new Set<string>();
    const res = scopedAgentActivityNotices(trades, accounts, seen, "practice");
    assert.strictEqual(res.notices.length, 1);
    assert.strictEqual(res.notices[0].accountId, "acc-practice");
    assert.strictEqual(res.otherWorkspaceCount, 1);
  });
});
