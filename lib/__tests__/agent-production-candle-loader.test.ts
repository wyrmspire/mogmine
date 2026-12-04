// Wave 20: the production composition root (lib/agent/production-candle-loader.ts) is what supplies the
// archive write-through writer to candle loads; the route layer passes that loader into the handlers.
// The in-graph default (lib/agent/candles.ts) stays writer-less so the #185a server graph never reaches
// the top-up store. Env is faked with dummy values: constructing the store client performs no network I/O,
// and the writer is asserted by shape only — it is never invoked.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultCandleLoader } from "../agent/candles.ts";
import { productionCandleLoader } from "../agent/production-candle-loader.ts";

test("production wiring: the composed loader carries the store-backed archive writer", () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  try {
    const loader = productionCandleLoader();
    assert.equal(typeof loader.archiveWriter, "function");
    assert.equal(loader.provider.name, "yahoo_finance");
    assert.equal(typeof loader.archive, "function");
    assert.equal(productionCandleLoader(), loader); // one shared singleton: one cache, one upstream limiter
  } finally {
    if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = url;
    if (key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = key;
  }
});

test("production wiring: the in-graph default loader has no writer (the store stays out of the #185a graph)", () => {
  assert.equal(defaultCandleLoader().archiveWriter, undefined);
});
