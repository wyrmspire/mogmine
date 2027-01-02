// docs/47 / NerdOut 71: EYE retirement of superseded questions — the
// retirement input must name its replacement (source-linked), the fold
// keeps a retired item's answer history, the queue puts retired last,
// and retireEyeItem refuses missing or already-retired items without
// touching anything else. Pure fakes: no SDK, no I/O.
import test from "node:test";
import assert from "node:assert/strict";
import { eyeRetirementUpdate, parseEyeRetirementInput } from "../eye/model.ts";
import { foldEyeItems, sortEyeQueue } from "../eye/view.ts";
import { retireEyeItem, type EyeDb, type EyeQuery } from "../eye/server.ts";

const T = (day: number) => `2026-12-${String(day).padStart(2, "0")}T12:00:00.000Z`;

function itemRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "item-1", agent: "Tappy", category: "picture_verdict", priority: "normal",
    question: "Does this look right?", detail: null, options: null, artifact: null,
    status: "awaiting", seen_at: null, answered_at: null, created_at: T(10),
    retired_at: null, retired_by: null, superseded_by: null, retire_reason: null,
    ...over,
  };
}

function answerRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    item_id: "item-1", revision: 1, choice: "looks_right", free_text: null,
    explanation: "Reads clean.", assistance: "independent", created_at: T(11),
    ...over,
  };
}

test("retirement input requires the agent and the superseding source link", () => {
  const ok = parseEyeRetirementInput({ agent: "Tappy", supersededBy: "item-2", reason: "Asked better there." });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.supersededBy, "item-2");
    assert.equal(ok.value.reason, "Asked better there.");
  }
  const noLink = parseEyeRetirementInput({ agent: "Tappy" });
  assert.equal(noLink.ok, false);
  const noAgent = parseEyeRetirementInput({ supersededBy: "mogmine#500" });
  assert.equal(noAgent.ok, false);
  const noReason = parseEyeRetirementInput({ agent: "Tappy", supersededBy: "mogmine#500" });
  assert.equal(noReason.ok, true);
  if (noReason.ok) assert.equal(noReason.value.reason, null);
});

test("the retirement update writes only status and the audit fields", () => {
  const update = eyeRetirementUpdate({ agent: "Tappy", supersededBy: "item-2", reason: null }, T(20));
  assert.deepEqual(update, {
    status: "retired", retired_at: T(20), retired_by: "Tappy",
    superseded_by: "item-2", retire_reason: null,
  });
});

test("a retired item folds with its audit fields and keeps its answer history", () => {
  const items = foldEyeItems(
    [itemRow({
      status: "retired", answered_at: T(12),
      retired_at: T(20), retired_by: "Tappy", superseded_by: "item-2", retire_reason: "Replaced.",
    })],
    [answerRow()],
    [],
  );
  assert.ok(items);
  assert.equal(items.length, 1);
  assert.equal(items[0].status, "retired");
  assert.equal(items[0].supersededBy, "item-2");
  assert.equal(items[0].retiredBy, "Tappy");
  assert.equal(items[0].answer?.choice, "looks_right");
  assert.equal(items[0].answerCount, 1);
});

test("a retired row without its source link is malformed, never guessed at", () => {
  const items = foldEyeItems(
    [itemRow({ status: "retired", retired_at: T(20), retired_by: "Tappy", superseded_by: null })],
    [], [],
  );
  assert.equal(items, null);
});

test("a pre-migration row without retirement columns folds with nulls", () => {
  const row = itemRow();
  delete row.retired_at; delete row.retired_by; delete row.superseded_by; delete row.retire_reason;
  const items = foldEyeItems([row], [], []);
  assert.ok(items);
  assert.equal(items[0].status, "awaiting");
  assert.equal(items[0].retiredAt, null);
  assert.equal(items[0].supersededBy, null);
});

test("the queue orders awaiting, then answered, then retired", () => {
  const items = foldEyeItems([
    itemRow({ id: "r1", status: "retired", retired_at: T(20), retired_by: "Tappy", superseded_by: "item-2" }),
    itemRow({ id: "a1", status: "answered", answered_at: T(13) }),
    itemRow({ id: "w1", status: "awaiting" }),
  ], [], []);
  assert.ok(items);
  assert.deepEqual(sortEyeQueue(items).map((i) => i.id), ["w1", "a1", "r1"]);
});

// Minimal EyeDb fake: one items table, select + update over plain rows.
// The update honours eq/neq filters like PostgREST does, so the guarded
// retirement write only lands on a row that still matches. `staleReads`
// makes the first N status reads return the snapshot taken when the fake
// was built - that is how a test stages two callers who both observed the
// item as live before either write landed.
type FakeResult = { data: unknown; error: { code?: string; message?: string } | null };
type FakeFilter = { op: "eq" | "neq"; column: string; value: string };

class FakeQuery implements EyeQuery {
  private filters: FakeFilter[] = [];
  private run: (filters: FakeFilter[]) => FakeResult;
  constructor(run: (filters: FakeFilter[]) => FakeResult) { this.run = run; }
  eq(column: string, value: string): EyeQuery { this.filters.push({ op: "eq", column, value }); return this; }
  neq(column: string, value: string): EyeQuery { this.filters.push({ op: "neq", column, value }); return this; }
  select(): EyeQuery { return this; }
  order(): EyeQuery { return this; }
  limit(): EyeQuery { return this; }
  maybeSingle() { return Promise.resolve(this.run(this.filters)); }
  then<TResult1 = FakeResult, TResult2 = never>(
    onfulfilled?: ((value: FakeResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.run(this.filters)).then(onfulfilled, onrejected);
  }
}

function fakeDb(
  rows: Map<string, Record<string, unknown>>,
  opts: { staleReads?: number; snapshotStatus?: string } = {},
): { db: EyeDb; updates: Record<string, unknown>[] } {
  const updates: Record<string, unknown>[] = [];
  let staleLeft = opts.staleReads ?? 0;
  const snapshotRow = rows.get("item-1");
  const snapshot = opts.snapshotStatus !== undefined
    ? { status: opts.snapshotStatus }
    : snapshotRow ? { status: snapshotRow.status } : null;
  const db: EyeDb = {
    from: () => ({
      select: () => new FakeQuery(() => {
        if (staleLeft > 0) { staleLeft -= 1; return { data: snapshot, error: null }; }
        const row = rows.get("item-1");
        return { data: row ? { status: row.status } : null, error: null };
      }),
      insert: () => Promise.resolve({ data: null, error: null }),
      update: (row: Record<string, unknown>) => new FakeQuery((filters) => {
        const current = rows.get("item-1");
        if (!current) return { data: null, error: null };
        const matches = filters.every((f) => f.op === "eq"
          ? current[f.column] === f.value
          : current[f.column] !== f.value);
        if (!matches) return { data: null, error: null };
        updates.push(row);
        Object.assign(current, row);
        return { data: { id: current.id }, error: null };
      }),
    }),
  };
  return { db, updates };
}

test("retireEyeItem stamps the row once and refuses a second retirement", async () => {
  const rows = new Map([["item-1", itemRow()]]);
  const { db, updates } = fakeDb(rows);
  const input = { agent: "Tappy", supersededBy: "item-2", reason: "Replaced." };
  const first = await retireEyeItem(db, "item-1", input);
  assert.equal(first.ok, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].status, "retired");
  assert.equal(updates[0].superseded_by, "item-2");
  const second = await retireEyeItem(db, "item-1", input);
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.status, 409);
    assert.equal(second.code, "already_retired");
  }
  assert.equal(updates.length, 1);
});

test("retireEyeItem 404s on a missing item and writes nothing", async () => {
  const { db, updates } = fakeDb(new Map());
  const result = await retireEyeItem(db, "item-1", { agent: "Tappy", supersededBy: "item-2", reason: null });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 404);
  assert.equal(updates.length, 0);
});

test("competing retirements produce exactly one receipt and keep the winner's pointer", async () => {
  const rows = new Map([["item-1", itemRow()]]);
  // Both callers read the item as live before either write landed.
  const { db, updates } = fakeDb(rows, { staleReads: 2 });
  const first = await retireEyeItem(db, "item-1", { agent: "Tappy", supersededBy: "item-2", reason: null });
  assert.equal(first.ok, true);
  const second = await retireEyeItem(db, "item-1", { agent: "Claude", supersededBy: "item-3", reason: null });
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.status, 409);
    assert.equal(second.code, "already_retired");
  }
  assert.equal(updates.length, 1);
  assert.equal(rows.get("item-1")?.superseded_by, "item-2");
  assert.equal(rows.get("item-1")?.retired_by, "Tappy");
});

test("a pre-fix retired row replayed through retireEyeItem keeps its original receipt", async () => {
  const rows = new Map([["item-1", itemRow({
    status: "retired", retired_at: T(20), retired_by: "Tappy", superseded_by: "item-2", retire_reason: "Replaced.",
  })]]);
  const { db, updates } = fakeDb(rows);
  const result = await retireEyeItem(db, "item-1", { agent: "Claude", supersededBy: "item-3", reason: null });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 409);
  assert.equal(updates.length, 0);
  assert.equal(rows.get("item-1")?.superseded_by, "item-2");
  assert.equal(rows.get("item-1")?.retired_by, "Tappy");
});

test("a retirement whose item vanishes before the guarded write 404s and writes nothing", async () => {
  const { db, updates } = fakeDb(new Map(), { staleReads: 1, snapshotStatus: "awaiting" });
  const result = await retireEyeItem(db, "item-1", { agent: "Tappy", supersededBy: "item-2", reason: null });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 404);
  assert.equal(updates.length, 0);
});
