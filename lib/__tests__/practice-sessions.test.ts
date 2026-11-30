import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { makeAccount, type TradingAccount } from "../accounts.ts";
import { computeCampaignSummary, practiceSessionResume, sanitizePracticeSession, type PracticeSessionScope } from "../practice-sessions.ts";
import {
  archivePracticeSession, completePracticeSession, createPracticeSession, getPracticeSessionsBackup,
  getPracticeSessionsState, hydratePracticeSessions, pausePracticeSession, PRACTICE_SESSIONS_STORAGE_KEY,
  restorePracticeSessions, resumePracticeSession, updatePracticeSession,
} from "../practice-sessions-store.ts";
import { normalizeTrade } from "../trades.ts";

const started = "2026-11-29T18:00:00.000Z";
const paused = "2026-11-29T18:15:00.000Z";
const resumed = "2026-11-30T14:00:00.000Z";
const market_date = "2026-10-14";
const cursor_time = "2026-10-13T22:30:00.000Z"; // Globex belongs to Oct 14.
const stop = "2026-10-14T15:18:00.000Z";
const input = { market_date, cursor_time, title: "Opening range" };
const accountInput = { name: "Eval 50K", starting_balance_cents: 5_000_000, now: started };
const practice = makeAccount({ ...accountInput, id: "practice", environment: "practice", target_reps: 100, r_size_cents: 10_000 });
const legacy = makeAccount({ ...accountInput, id: "legacy", mode: "replay" });
const trading = makeAccount({ ...accountInput, id: "trading", mode: "eval" });
const targets = Object.freeze({ trading: trading.id, practice: practice.id });
const scope: PracticeSessionScope = Object.freeze({ workspace: "practice", writeTargets: targets, accounts: [practice, legacy, trading] });

const sample = {
  ...input, id: "first", user_id: practice.user_id, account_id: practice.id, status: "active",
  started_at: started, updated_at: started, completed_at: null,
};

let raw: string | null = null;
let blockWrite = false;
let onStorage: ((event: { key: string | null }) => void) | undefined;
let queue = Promise.resolve<unknown>(undefined);
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    navigator: {
      locks: {
        request<T>(key: string, work: () => T): Promise<T> {
          assert.equal(key, PRACTICE_SESSIONS_STORAGE_KEY);
          const result = queue.then(work);
          queue = result.catch(() => {});
          return result;
        },
      },
    },
    addEventListener(type: string, listener: typeof onStorage) {
      assert.equal(type, "storage");
      onStorage = listener;
    },
    localStorage: {
      getItem(key: string) {
        assert.equal(key, PRACTICE_SESSIONS_STORAGE_KEY);
        return raw;
      },
      setItem(key: string, value: string) {
        assert.equal(key, PRACTICE_SESSIONS_STORAGE_KEY);
        if (blockWrite) throw new Error("Storage quota");
        raw = value;
      },
    },
  },
});
after(() => Reflect.deleteProperty(globalThis, "window"));

test("sanitizer keeps actual timestamps and Practice cursor independent", () => {
  const session = sanitizePracticeSession({ ...sample, cursor_time: "2026-10-13T18:30:00-04:00", trade_ids: ["t", "t"], call_ids: ["skip"] });
  assert.ok(session);
  assert.equal(session.cursor_time, cursor_time);
  assert.equal(session.started_at, started);
  assert.deepEqual(session.trade_ids, ["t"]);
  assert.deepEqual(session.call_ids, ["skip"]);
  for (const invalid of [
    { market_date: "2026-02-30" }, { cursor_time: "2026-10-14T24:00:00Z" }, { cursor_time: started },
    { cursor_time: "2026-10-14T10:18:00" }, { started_at: null }, { updated_at: stop },
    { completed_at: started }, { status: "completed" }, { user_id: null }, { account_id: " " },
  ]) assert.equal(sanitizePracticeSession({ ...sample, ...invalid }), null);
});

test("same-date passes persist independently and resume the exact selected ID and cursor", async () => {
  hydratePracticeSessions();
  assert.deepEqual(getPracticeSessionsBackup(), []);
  const [a, b] = await Promise.all([
    createPracticeSession(scope, input, started),
    createPracticeSession(scope, { ...input, title: "Alternate management" }, started),
  ]);
  assert.ok(a && b);
  assert.notEqual(a.id, b.id);
  assert.equal(b.market_date, a.market_date);
  const saved = await pausePracticeSession(scope, a.id, stop, paused);
  assert.ok(saved);
  assert.equal(saved.status, "paused");
  assert.equal(saved.started_at, started);
  assert.equal(saved.updated_at, paused);
  assert.equal(await pausePracticeSession(scope, a.id, cursor_time, paused), null);
  const backup = getPracticeSessionsBackup();
  assert.equal(await restorePracticeSessions([], scope.accounts), true);
  assert.equal(await restorePracticeSessions(backup, scope.accounts), true);
  onStorage?.({ key: PRACTICE_SESSIONS_STORAGE_KEY });
  const reopened = await resumePracticeSession(scope, a.id, resumed);
  assert.ok(reopened);
  assert.deepEqual(practiceSessionResume(reopened), { accountId: practice.id, sessionId: a.id, marketDate: market_date, cursorTime: stop });
  assert.equal(reopened.started_at, started);
  assert.equal(reopened.updated_at, resumed);
  assert.equal(reopened.status, "active");
  assert.equal(await resumePracticeSession(scope, "deleted", resumed), null);
  assert.equal(await updatePracticeSession(scope, a.id, { cursor_time }, paused), null);
  assert.deepEqual(getPracticeSessionsState().sessions.find((session) => session.id === b.id), b);
  assert.equal((await completePracticeSession(scope, a.id, resumed))?.completed_at, resumed);
  assert.equal(await resumePracticeSession(scope, a.id, resumed), null);
  assert.equal((await archivePracticeSession(scope, a.id, resumed))?.completed_at, resumed);
  assert.equal(await resumePracticeSession(scope, a.id, resumed), null);
  assert.deepEqual(targets, { trading: trading.id, practice: practice.id });
  assert.equal(scope.workspace, "practice");
});

test("wrong workspace, write target, owner or account environment fails closed", async () => {
  const record = await createPracticeSession(scope, input, started);
  assert.ok(record);
  const before = raw;
  const withAccount = (account: TradingAccount) => ({ ...scope, accounts: [account], writeTargets: { ...targets, practice: account.id } });
  for (const invalid of [
    { ...scope, workspace: "trading" } as const,
    { ...scope, workspace: "lab" } as const,
    { ...scope, writeTargets: { ...targets, practice: null } },
    { ...scope, writeTargets: { ...targets, practice: "missing" } },
    withAccount(trading), withAccount({ ...practice, archived: true }), withAccount({ ...practice, lifecycle: "completed" }),
    withAccount({ ...practice, mode: "eval" }),
    withAccount({ ...practice, environment: "unknown" as TradingAccount["environment"] }),
    withAccount({ ...practice, user_id: "" }),
  ]) {
    assert.equal(await createPracticeSession(invalid, input, started), null);
    assert.equal(await resumePracticeSession(invalid, record.id, resumed), null);
  }
  assert.equal(await resumePracticeSession(withAccount(legacy), record.id, resumed), null);
  assert.equal(await pausePracticeSession(withAccount({ ...practice, user_id: "other" }), record.id, stop, paused), null);
  assert.equal(await restorePracticeSessions([{ ...record, account_id: trading.id }], scope.accounts), false);
  assert.equal(raw, before);
  assert.equal((await createPracticeSession(withAccount(legacy), input, started))?.account_id, legacy.id);
});

test("failed writes preserve the last checkpoint and explicit restore repairs unreadable storage", async () => {
  const record = await createPracticeSession(scope, input, started);
  assert.ok(record);
  const backup = getPracticeSessionsBackup();
  const before = raw;
  blockWrite = true;
  assert.equal(await pausePracticeSession(scope, record.id, stop, paused), null);
  blockWrite = false;
  assert.equal(getPracticeSessionsState().saved, false);
  assert.equal(raw, before);
  assert.equal(await restorePracticeSessions([record, record], scope.accounts), false);
  raw = "unreadable";
  onStorage?.({ key: PRACTICE_SESSIONS_STORAGE_KEY });
  assert.equal(await createPracticeSession(scope, input, started), null);
  assert.equal(raw, "unreadable");
  assert.equal(await restorePracticeSessions(backup, scope.accounts), true);
  assert.equal((await resumePracticeSession(scope, record.id, resumed))?.cursor_time, cursor_time);
});

test("campaign results count only distinct, owned session reps and expose actual denominators", () => {
  const pass = sanitizePracticeSession({ ...sample, trade_ids: ["one", "other-account", "foreign", "sample", "conflict"] });
  assert.ok(pass);
  const trade = (id: string, patch = {}) => normalizeTrade({
    id, user_id: practice.user_id, account_id: practice.id, symbol: "MES", direction: "LONG", quantity: 1,
    entry_time: cursor_time, exit_time: stop, entry_price: 6000, exit_price: 6005, ...patch,
  });
  const one = trade("one");
  const two = trade("two");
  assert.ok(one && two);
  const graded = { ...one, checklist_state: [{ id: "plan", checked: true, label: "Follow plan" }] };
  assert.deepEqual(computeCampaignSummary(practice, [pass, { ...pass, id: "second-pass" }], [
    graded, graded, { ...two, practice_session_id: pass.id }, trade("other-account", { account_id: trading.id })!,
    { ...one, id: "foreign", user_id: "other" }, { ...one, id: "sample", is_sample: true },
    { ...one, id: "conflict", practice_session_id: "different-pass" },
    trade("unlinked")!,
  ]), { reps: 2, targetReps: 100, resultR: 0.5, resultCount: 2, processFollowed: 1, processTotal: 1 });
  assert.equal(computeCampaignSummary(trading, [pass], [one]).resultR, null);
});

test("migration adds only the two MogMine containers and extends owner-scoped restore", () => {
  const path = "../../supabase/migrations/20261129230000_mogmine_practice_and_lab_containers.sql";
  const sql = readFileSync(new URL(path, import.meta.url), "utf8");
  const tables = ["mogmine_practice_sessions", "mogmine_lab_projects"];
  const predicate = "user_id = (select auth.uid()) and (select public.mogmine_is_allowed())";
  assert.deepEqual([...sql.matchAll(/create table public\.(\w+)/g)].map(([, name]) => name), tables);
  assert.doesNotMatch(sql, /showmob_|create unique index|unique\s*\(|security definer/i);
  for (const name of tables) {
    const table = sql.split(`create table public.${name} (`)[1].split("\n);")[0];
    assert.ok(table.includes("primary key (user_id, id)"));
    assert.ok(table.includes("record jsonb not null") && table.includes("references auth.users (id) on delete cascade"));
    assert.ok(sql.includes(`alter table public.${name} enable row level security;`));
    assert.ok(sql.includes(`revoke all on table public.${name} from public, anon, authenticated;`));
    assert.ok(sql.includes(`grant select, insert, update, delete on table public.${name} to authenticated, service_role;`));
    assert.ok(sql.includes(`create policy ${name}_own on public.${name} for all to authenticated\n  using (${predicate})`));
    assert.ok(sql.includes(`create trigger ${name}_touch before insert or update on public.${name}`));
  }
  assert.equal(sql.match(/with check\s*\(\s*user_id = \(select auth.uid\(\)\) and \(select public.mogmine_is_allowed\(\)\)/g)?.length, 2);
  assert.match(sql, /from public\.mogmine_accounts as account\s+where account\.user_id = mogmine_practice_sessions\.user_id and account\.id = mogmine_practice_sessions\.account_id/);
  assert.match(sql, /record->>'environment' = 'practice'/);
  assert.match(sql, /mogmine_practice_sessions \(user_id, account_id, market_date\)/);
  assert.match(sql, /mogmine_lab_projects \(user_id, playbook_id\)/);
  assert.match(sql, /status in \('exploring', 'frozen', 'validated', 'rejected', 'archived'\)/);
  assert.match(sql, /language plpgsql\s+security invoker\s+set search_path = ''/);
  assert.match(sql, /p_table not in \([^;]+'mogmine_daily_reviews', 'mogmine_practice_sessions', 'mogmine_lab_projects'\)/);
  assert.match(sql, /delete from public\.%I where user_id = auth\.uid\(\)/);
});
