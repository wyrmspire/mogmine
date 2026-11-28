import assert from "node:assert/strict";
import { test } from "node:test";
import { demoTrades } from "../fixtures.ts";
import {
  addTradeAndFlush, buildBackup, buildQuarantineExport, flushJournal, getJournalRecoveryNotice,
  getJournalState, getQuarantinedRecords, hydrateJournal, parseBackupFile, resetJournalForTests,
  restoreJournalBackup,
} from "../store.ts";

const STORAGE_KEY = "mogmine-trades-v3";
const QUARANTINE_KEY = "mogmine-trades-quarantine-v1";
const RAW_RECOVERY_KEY = "mogmine-trades-raw-recovery-v1";

function installMemoryStorage() {
  const memory = new Map<string, string>();
  const storage = {
    getItem(key: string) { return memory.has(key) ? memory.get(key)! : null; },
    setItem(key: string, value: string) { memory.set(key, value); },
    removeItem(key: string) { memory.delete(key); },
    clear() { memory.clear(); },
    key(index: number) { return [...memory.keys()][index] ?? null; },
    get length() { return memory.size; },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage, writable: true });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: storage,
      addEventListener() {},
    },
    writable: true,
  });
  return storage;
}

/** A valid stored real trade: a fixture's shape under a fresh id, so fixture refresh never touches it. */
function storedTrade(id: string) {
  const fixture = demoTrades[0];
  assert.ok(fixture);
  return { ...fixture, id, is_sample: false };
}

// D-02: a closed record whose exit is missing. Recoverable by hand, so it must never be silently dropped.
const missingExit = {
  id: "broken-missing-exit",
  symbol: "MES",
  direction: "LONG",
  entry_time: "2026-11-18T14:30:00.000Z",
  entry_price: 6900,
  status: "closed",
  note: "keep me verbatim",
};

// D-02: status says open but the exit fields are set, so normalizeTrade throws on it.
const statusDisagrees = {
  id: "broken-status-disagrees",
  symbol: "MES",
  direction: "SHORT",
  entry_time: "2026-11-18T15:00:00.000Z",
  entry_price: 6905,
  exit_time: "2026-11-18T15:30:00.000Z",
  exit_price: 6910,
  status: "open",
};

test("hydrateJournal quarantines malformed records instead of dropping them (D-02)", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();

  const goodA = storedTrade("real-good-a");
  const goodB = storedTrade("real-good-b");
  const raw = JSON.stringify([goodA, missingExit, goodB, statusDisagrees]);
  storage.setItem(STORAGE_KEY, raw);

  hydrateJournal();

  const after = getJournalState();
  assert.equal(after.hydrated, true);
  // The good records load; the malformed ones are not in the working list.
  assert.ok(after.trades.some((trade) => trade.id === "real-good-a"));
  assert.ok(after.trades.some((trade) => trade.id === "real-good-b"));
  assert.equal(after.trades.some((trade) => trade.id === missingExit.id), false);
  assert.equal(after.trades.some((trade) => trade.id === statusDisagrees.id), false);
  // The malformed records are reported, verbatim, as the recovery notice.
  assert.deepEqual(after.quarantined, [missingExit, statusDisagrees]);
  assert.deepEqual(getQuarantinedRecords(), [missingExit, statusDisagrees]);
  assert.deepEqual(getJournalRecoveryNotice(after), { count: 2, writesBlocked: false });
  // No write-back deleted them: the stored key still holds the original bytes,
  // and both the quarantine list and the byte-for-byte recovery copy preserve them.
  assert.equal(storage.getItem(STORAGE_KEY), raw);
  assert.deepEqual(JSON.parse(storage.getItem(QUARANTINE_KEY)!), [missingExit, statusDisagrees]);
  assert.equal(storage.getItem(RAW_RECOVERY_KEY), raw);

  // A reload reports the same records exactly once and loses nothing.
  resetJournalForTests();
  hydrateJournal();
  const reloaded = getJournalState();
  assert.ok(reloaded.trades.some((trade) => trade.id === "real-good-a"));
  assert.ok(reloaded.trades.some((trade) => trade.id === "real-good-b"));
  assert.deepEqual(reloaded.quarantined, [missingExit, statusDisagrees]);
  assert.deepEqual(JSON.parse(storage.getItem(QUARANTINE_KEY)!), [missingExit, statusDisagrees]);
  assert.equal(storage.getItem(STORAGE_KEY), raw);
  assert.equal(storage.getItem(RAW_RECOVERY_KEY), raw);

  resetJournalForTests();
});

test("hydrateJournal leaves a clean journal and its write-back unchanged (D-02)", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();

  const good = storedTrade("real-good-only");
  storage.setItem(STORAGE_KEY, JSON.stringify([good]));

  hydrateJournal();

  const after = getJournalState();
  assert.equal(after.hydrated, true);
  assert.deepEqual(after.quarantined, []);
  assert.equal(getJournalRecoveryNotice(after), null);
  assert.ok(after.trades.some((trade) => trade.id === "real-good-only"));
  // Nothing was quarantined, so nothing is preserved and the usual write-back still happens.
  assert.equal(storage.getItem(QUARANTINE_KEY), null);
  assert.equal(storage.getItem(RAW_RECOVERY_KEY), null);
  const written = JSON.parse(storage.getItem(STORAGE_KEY)!) as { id: string }[];
  assert.ok(written.some((trade) => trade.id === "real-good-only"));

  resetJournalForTests();
});

test("recovery export round-trips raw JSON values without replacing valid trades", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();
  storage.setItem(STORAGE_KEY, JSON.stringify([storedTrade("keep-existing"), missingExit]));
  hydrateJournal();

  const raw = ["{unreadable", null, { id: "raw", candles: [1, 2], note: "<script>raw text</script>" }, missingExit];
  const exported = buildQuarantineExport(raw);
  assert.deepEqual(exported.trades, []);
  const parsed = parseBackupFile(JSON.stringify(exported));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.quarantined, raw);
  assert.equal(restoreJournalBackup(parsed.trades, parsed.quarantined), true);
  assert.ok(getJournalState().trades.some(({ id }) => id === "keep-existing"));
  assert.deepEqual(getQuarantinedRecords(), [missingExit, ...raw.slice(0, -1)]);
  assert.deepEqual(JSON.parse(storage.getItem(QUARANTINE_KEY)!), getQuarantinedRecords());
  resetJournalForTests();
});

test("a full backup restores valid trades and separately preserves raw quarantined records", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();
  hydrateJournal();

  const raw = [missingExit, statusDisagrees];
  const backup = buildBackup([storedTrade("from-backup")], undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, raw);
  const parsed = parseBackupFile(JSON.stringify(backup));
  assert.ok(parsed.ok);
  assert.equal(restoreJournalBackup(parsed.trades, parsed.quarantined), true);
  resetJournalForTests();
  hydrateJournal();
  assert.deepEqual(getQuarantinedRecords(), raw);
  assert.ok(getJournalState().trades.some(({ id }) => id === "from-backup"));
  assert.ok(!getJournalState().trades.some(({ id }) => id === missingExit.id));
  assert.equal(parseBackupFile(JSON.stringify({ ...backup, quarantined: missingExit })).ok, false);
  assert.ok(storage.getItem(QUARANTINE_KEY));
  resetJournalForTests();
});

test("a backup restore that cannot save its quarantine does not replace existing trades", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();
  storage.setItem(STORAGE_KEY, JSON.stringify([storedTrade("keep-existing")]));
  hydrateJournal();
  const current = storage.getItem(STORAGE_KEY);
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === QUARANTINE_KEY) throw new DOMException("Storage quota reached", "QuotaExceededError");
    write(key, value);
  };
  assert.equal(restoreJournalBackup([storedTrade("replacement")], [missingExit]), false);
  assert.equal(storage.getItem(STORAGE_KEY), current);
  assert.ok(getJournalState().trades.some(({ id }) => id === "keep-existing"));
  assert.deepEqual(getQuarantinedRecords(), []);
  resetJournalForTests();
});

for (const key of [RAW_RECOVERY_KEY, QUARANTINE_KEY]) {
  test(`quota failure writing ${key} blocks later journal writes and keeps recovery export available`, () => {
    const storage = installMemoryStorage();
    resetJournalForTests();
    const raw = JSON.stringify([storedTrade("valid"), missingExit]);
    storage.setItem(STORAGE_KEY, raw);
    const write = storage.setItem;
    storage.setItem = (target, value) => {
      if (target === key) throw new DOMException("Storage quota reached", "QuotaExceededError");
      write(target, value);
    };

    hydrateJournal();
    assert.equal(getJournalState().saveState, "error");
    assert.deepEqual(getJournalRecoveryNotice(getJournalState()), { count: 1, writesBlocked: true });
    assert.deepEqual(buildQuarantineExport(getQuarantinedRecords()).quarantined, [missingExit]);
    assert.ok(getJournalState().trades.some(({ id }) => id === "valid"));
    assert.equal(addTradeAndFlush(storedTrade("unsaved")), false);
    assert.equal(flushJournal(), false);
    assert.equal(restoreJournalBackup([storedTrade("replacement")]), false);
    assert.equal(storage.getItem(STORAGE_KEY), raw);

    storage.setItem = write;
    resetJournalForTests();
    hydrateJournal();
    assert.deepEqual(getJournalRecoveryNotice(getJournalState()), { count: 1, writesBlocked: false });
    assert.equal(addTradeAndFlush(storedTrade("after-recovery")), true);
    assert.deepEqual(JSON.parse(storage.getItem(QUARANTINE_KEY)!), [missingExit]);
    resetJournalForTests();
  });
}

test("hydrateJournal quarantines an unreadable payload instead of overwriting it (D-02)", () => {
  const storage = installMemoryStorage();
  resetJournalForTests();

  storage.setItem(STORAGE_KEY, "{not json");

  hydrateJournal();

  const after = getJournalState();
  assert.equal(after.hydrated, true);
  assert.deepEqual(after.quarantined, ["{not json"]);
  assert.equal(storage.getItem(STORAGE_KEY), "{not json");
  assert.equal(storage.getItem(RAW_RECOVERY_KEY), "{not json");
  assert.deepEqual(JSON.parse(storage.getItem(QUARANTINE_KEY)!), ["{not json"]);

  resetJournalForTests();
});
