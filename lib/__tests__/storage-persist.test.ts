import test from "node:test";
import assert from "node:assert/strict";
import {
  STORAGE_WARN_DISMISSED_KEY,
  dismissStorageEvictionWarning,
  getStoragePersistState,
  hydrateStoragePersist,
  isStandalonePwa,
  resetStoragePersistForTests,
  shouldWarnLocalEviction,
} from "../storage-persist.ts";
import type { StoragePersistStatus } from "../storage-persist.ts";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
    clear() {
      data.clear();
    },
  };
}

async function withGlobals(
  overrides: { window?: unknown; navigator?: unknown; localStorage?: unknown },
  fn: () => Promise<void> | void,
) {
  const keys = Object.keys(overrides) as Array<keyof typeof overrides>;
  const prev = new Map<PropertyKey, PropertyDescriptor | undefined>();

  for (const key of keys) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: overrides[key],
      configurable: true,
      writable: true,
    });
  }

  try {
    await fn();
  } finally {
    for (const key of keys) {
      const desc = prev.get(key);
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
}

test("shouldWarnLocalEviction matrix warns only for local non-PWA undismissed best-effort or unsupported", () => {
  const statuses: StoragePersistStatus[] = ["unknown", "persisted", "best-effort", "unsupported"];

  for (const status of statuses) {
    for (const syncEnabled of [false, true]) {
      for (const standalonePwa of [false, true]) {
        for (const dismissed of [false, true]) {
          const expected =
            !syncEnabled &&
            !standalonePwa &&
            !dismissed &&
            (status === "best-effort" || status === "unsupported");

          assert.equal(
            shouldWarnLocalEviction({ status, syncEnabled, standalonePwa, dismissed }),
            expected,
            `unexpected result for status=${status} sync=${syncEnabled} pwa=${standalonePwa} dismissed=${dismissed}`,
          );
        }
      }
    }
  }
});

test("isStandalonePwa handles SSR, display-mode standalone, iOS navigator.standalone, and throwing matchMedia", () => {
  assert.equal(isStandalonePwa(), false);
  assert.equal(
    isStandalonePwa({
      matchMedia: ((query: string) => ({ matches: query === "(display-mode: standalone)" })) as Window["matchMedia"],
    }),
    true,
  );
  assert.equal(
    isStandalonePwa({
      matchMedia: (() => ({ matches: false })) as unknown as Window["matchMedia"],
      navigator: { standalone: true } as unknown as Navigator,
    }),
    true,
  );
  assert.equal(
    isStandalonePwa({
      matchMedia: (() => {
        throw new Error("matchMedia unsupported");
      }) as unknown as Window["matchMedia"],
      navigator: { standalone: false } as unknown as Navigator,
    }),
    false,
  );
});

test("hydrateStoragePersist falls back to unsupported in SSR/Node without storage API", async () => {
  resetStoragePersistForTests();
  await withGlobals({ window: undefined, navigator: undefined, localStorage: undefined }, async () => {
    const state = await hydrateStoragePersist();
    assert.equal(state.status, "unsupported");
    assert.equal(state.standalonePwa, false);
    assert.equal(state.dismissed, false);
    assert.ok(state.checkedAt !== null);
  });
});

test("hydrateStoragePersist skips persist() when persisted() is already true", async () => {
  resetStoragePersistForTests();
  let persistCalls = 0;

  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => true,
          persist: async () => {
            persistCalls += 1;
            return true;
          },
        },
      },
      localStorage: createMemoryStorage(),
    },
    async () => {
      const state = await hydrateStoragePersist();
      assert.equal(state.status, "persisted");
      assert.equal(persistCalls, 0);
    },
  );
});

test("hydrateStoragePersist calls persist() when persisted() is false and handles granted vs denied", async () => {
  resetStoragePersistForTests();
  let persistCalls = 0;

  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            persistCalls += 1;
            return true;
          },
        },
      },
      localStorage: createMemoryStorage(),
    },
    async () => {
      const grantedState = await hydrateStoragePersist();
      assert.equal(grantedState.status, "persisted");
      assert.equal(persistCalls, 1);
    },
  );

  resetStoragePersistForTests();
  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => false,
        },
      },
      localStorage: createMemoryStorage(),
    },
    async () => {
      const deniedState = await hydrateStoragePersist();
      assert.equal(deniedState.status, "best-effort");
    },
  );
});

test("hydrateStoragePersist falls back to unsupported when storage API throws", async () => {
  resetStoragePersistForTests();

  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => {
            throw new Error("SecurityError");
          },
          persist: async () => true,
        },
      },
      localStorage: createMemoryStorage(),
    },
    async () => {
      const state = await hydrateStoragePersist();
      assert.equal(state.status, "unsupported");
    },
  );

  resetStoragePersistForTests();
  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            throw new Error("SecurityError");
          },
        },
      },
      localStorage: createMemoryStorage(),
    },
    async () => {
      const state = await hydrateStoragePersist();
      assert.equal(state.status, "unsupported");
    },
  );
});

test("dismissStorageEvictionWarning persists flag in localStorage and survives re-hydration", async () => {
  resetStoragePersistForTests();
  const mem = createMemoryStorage();

  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => false,
        },
      },
      localStorage: mem,
    },
    async () => {
      const before = await hydrateStoragePersist();
      assert.equal(before.dismissed, false);

      dismissStorageEvictionWarning();
      assert.equal(mem.getItem(STORAGE_WARN_DISMISSED_KEY), "1");
      assert.equal(getStoragePersistState().dismissed, true);

      resetStoragePersistForTests();
      const afterReload = await hydrateStoragePersist();
      assert.equal(afterReload.dismissed, true);
    },
  );
});

test("dismissStorageEvictionWarning stays resilient when localStorage throws", async () => {
  resetStoragePersistForTests();
  const throwingStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };

  await withGlobals(
    {
      window: { matchMedia: () => ({ matches: false }) },
      navigator: { storage: { persisted: async () => false, persist: async () => false } },
      localStorage: throwingStorage,
    },
    async () => {
      await hydrateStoragePersist();
      dismissStorageEvictionWarning();
      assert.equal(getStoragePersistState().dismissed, true);
    },
  );
});
