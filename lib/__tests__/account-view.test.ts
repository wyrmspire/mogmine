import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeAccount } from "../accounts.ts";
import {
  accountViewLabel, filterToAccountView, primaryViewAccount, resolveAccountView, sanitizeAccountView,
  toggleAccountInView, viewIncludesReplay,
} from "../account-view.ts";
import { DEFAULT_PREFS, sanitizePrefs } from "../prefs-sanitize.ts";
import type { TradeRecord } from "../trades.ts";

const NOW = "2026-11-20T00:00:00Z";
const evalAcct = makeAccount({ id: "eval", name: "SIM Eval 50K", starting_balance_cents: 5_000_000, now: NOW, mode: "eval" });
const sim = makeAccount({ id: "sim", name: "SIM Sim 2", starting_balance_cents: 5_000_000, now: NOW, mode: "sim" });
const replay = makeAccount({ id: "replay", name: "Pretend Replay Oct 2026", starting_balance_cents: 0, now: NOW, mode: "replay" });
const accounts = [evalAcct, sim, replay];

const trade = (id: string, account_id: string | null, entry_time = "2026-11-20T15:00:00Z") =>
  ({ id, account_id, entry_time, is_sample: false }) as unknown as TradeRecord;
const trades = [trade("a", "eval"), trade("b", "sim"), trade("c", "replay"), trade("d", null)];
const ids = (list: readonly TradeRecord[]) => list.map((item) => item.id);

describe("account view", () => {
  it("defaults to all real accounts: practice out, unassigned in", () => {
    assert.deepEqual(ids(filterToAccountView(trades, accounts, "real")), ["a", "b", "d"]);
    assert.equal(viewIncludesReplay("real", accounts), false);
    assert.equal(accountViewLabel("real", accounts), "All real accounts");
  });

  it("all shows every trade, practice included", () => {
    assert.deepEqual(ids(filterToAccountView(trades, accounts, "all")), ["a", "b", "c", "d"]);
    assert.equal(viewIncludesReplay("all", accounts), true);
    assert.equal(accountViewLabel("all", accounts), "All accounts");
  });

  it("one practice account shows only its trades and names it", () => {
    assert.deepEqual(ids(filterToAccountView(trades, accounts, ["replay"])), ["c"]);
    assert.equal(viewIncludesReplay(["replay"], accounts), true);
    assert.equal(accountViewLabel(["replay"], accounts), "Pretend Replay Oct 2026");
    assert.equal(primaryViewAccount(["replay"], accounts, trades)?.id, "replay");
  });

  it("combines several accounts, practice or not", () => {
    assert.deepEqual(ids(filterToAccountView(trades, accounts, ["eval", "replay"])), ["a", "c"]);
    assert.equal(accountViewLabel(["eval", "replay"], accounts), "2 accounts");
  });

  // W10-B1: a selection whose accounts are all gone stays an explicit empty view, never a silent switch to "real".
  it("drops deleted accounts and keeps an emptied selection empty", () => {
    assert.deepEqual(resolveAccountView(["gone", "sim"], accounts), { kind: "some", ids: new Set(["sim"]) });
    assert.deepEqual(resolveAccountView(["gone"], accounts), { kind: "some", ids: new Set() });
    assert.deepEqual(ids(filterToAccountView(trades, accounts, ["gone"])), []);
  });

  it("toggling adds and removes; removing the last leaves an explicit empty selection", () => {
    const one = toggleAccountInView("real", "eval", accounts);
    assert.deepEqual(one, ["eval"]);
    const two = toggleAccountInView(one, "replay", accounts);
    assert.deepEqual(two, ["eval", "replay"]);
    assert.deepEqual(toggleAccountInView(two, "eval", accounts), ["replay"]);
    assert.deepEqual(toggleAccountInView(["replay"], "replay", accounts), []);
  });

  it("the default view's single account skips practice, as Today always did", () => {
    const recent = [trade("x", "replay", "2026-11-21T15:00:00Z"), trade("y", "sim", "2026-11-20T15:00:00Z")];
    assert.equal(primaryViewAccount("real", accounts, recent)?.id, "sim");
    assert.equal(primaryViewAccount("all", accounts, recent)?.id, "replay");
  });

  it("sanitizes stored values and round-trips through prefs", () => {
    assert.equal(sanitizeAccountView(undefined), "real");
    assert.equal(sanitizeAccountView("all"), "all");
    assert.equal(sanitizeAccountView("bogus"), "real");
    assert.deepEqual(sanitizeAccountView([]), []);
    assert.deepEqual(sanitizeAccountView(["a", "a", "", 3, "b"]), ["a", "b"]);
    assert.equal(DEFAULT_PREFS.accountView, "real");
    assert.deepEqual(sanitizePrefs({ accountView: ["replay"] }).accountView, ["replay"]);
  });
});
