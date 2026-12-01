import test from "node:test";
import assert from "node:assert";
import { loadDiagnostics } from "../diagnostics/load.ts";
import type { DiagnosticsSnapshot } from "../diagnostics/types";
import type { JournalCommands } from "../commands/journal-commands";

test("loadDiagnostics calls runner with ownerUserId and records", async () => {
  const stubSnapshot: DiagnosticsSnapshot = {
    generated_at: "2026-12-01T00:00:00.000Z",
    build: null,
    owner_user_id: "user-123",
    summary: { pass: 1, fail: 0, warn: 0, unavailable: 0 },
    counts: { trades: 0 },
    checks: [],
  };

  let calledWithInput: unknown = null;
  const mockRunner = (input: unknown) => {
    calledWithInput = input;
    return stubSnapshot;
  };

  const mockCommands: Partial<JournalCommands> = {
    list: async (type: string) => ({ ok: true, value: [] }),
    readSingleton: async () => ({ ok: true, value: null }),
  };

  const res = await loadDiagnostics("user-123", mockCommands as JournalCommands, mockRunner, "2026-12-01T00:00:00.000Z");
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.value, stubSnapshot);
  assert.strictEqual((calledWithInput as { ownerUserId: string }).ownerUserId, "user-123");
  assert.strictEqual((calledWithInput as { now: string }).now, "2026-12-01T00:00:00.000Z");
});
