import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseTvPositionBody } from "../tv-positions/parse.ts";
import { handleTvPositionWebhook, type TvPositionWriter } from "../tv-positions/handler.ts";
import { reduceTvPositionEvents } from "../tv-positions/reduce.ts";
import { resolveTvPositionOwner } from "../tv-positions/store.ts";
import type { TvPositionEvent } from "../tv-positions/events.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";

const hash = (body: string) => createHash("sha256").update(body).digest("hex");

// ---------------------------------------------------------------- parser

test("parser reads TradingView's documented default message for entry, target and stop", () => {
  // The documented example shape: "SWRD, 1m long position, price hits En at 54. Qty: 196. PnL: 3.38."
  const entry = parseTvPositionBody("MES1!, 1m long position, price hits En at 7215. Qty: 6. PnL: 0.");
  assert.equal(entry.parseStatus, "parsed");
  assert.equal(entry.sourceFormat, "tv_text");
  assert.equal(entry.ticker, "MES1!");
  assert.equal(entry.symbol, "MES");
  assert.equal(entry.direction, "LONG");
  assert.equal(entry.levelHit, "entry");
  assert.equal(entry.price, 7215);
  assert.equal(entry.qty, 6);
  assert.equal(entry.pnl, 0);

  const target = parseTvPositionBody("MES1!, 1m long position, price hits TP at 7235. Qty: 6. PnL: 600.");
  assert.equal(target.levelHit, "target");
  assert.equal(target.price, 7235);
  assert.equal(target.pnl, 600);

  const stop = parseTvPositionBody("MES1!, 1m short position, price hits SL at 7222.25. Qty: 8. PnL: -300.");
  assert.equal(stop.levelHit, "stop");
  assert.equal(stop.direction, "SHORT");
  assert.equal(stop.price, 7222.25);
  assert.equal(stop.pnl, -300);

  const documented = parseTvPositionBody("SWRD, 1m long position, price hits En at 54. Qty: 196. PnL: 3.38.");
  assert.equal(documented.parseStatus, "parsed");
  assert.equal(documented.ticker, "SWRD");
  assert.equal(documented.symbol, null);
  assert.equal(documented.price, 54);
  assert.equal(documented.qty, 196);
  assert.equal(documented.pnl, 3.38);
});

test("parser reads a JSON body with explicit fields, including its event time", () => {
  const parsed = parseTvPositionBody(JSON.stringify({
    secret: "ignored-by-the-parser",
    ticker: "CME_MINI:MNQ1!",
    direction: "short",
    level: "take_profit",
    price: "21450.5",
    quantity: 2,
    pnl: -150,
    time: "2026-12-08T15:00:00Z",
  }));
  assert.equal(parsed.parseStatus, "parsed");
  assert.equal(parsed.sourceFormat, "json");
  assert.equal(parsed.symbol, "MNQ");
  assert.equal(parsed.direction, "SHORT");
  assert.equal(parsed.levelHit, "target");
  assert.equal(parsed.price, 21450.5);
  assert.equal(parsed.qty, 2);
  assert.equal(parsed.pnl, -150);
  assert.equal(parsed.eventTime, "2026-12-08T15:00:00.000Z");
});

test("parser stores garbage as unparsed instead of dropping it", () => {
  const parsed = parseTvPositionBody("this is not an alert at all");
  assert.equal(parsed.parseStatus, "unparsed");
  assert.equal(parsed.sourceFormat, "raw");
  assert.equal(parsed.levelHit, "unknown");
  assert.equal(parsed.price, null);
});

// ---------------------------------------------------------------- handler

const NOW = Date.parse("2026-12-08T15:00:00.000Z");
const SECRET = "s3cret";
const AUTHED_URL = "http://localhost/x?secret=" + SECRET;
const WRONG_URL = "http://localhost/x?secret=" + "wrong";
const ENTRY_TEXT = "MES1!, 1m long position, price hits En at 7215. Qty: 6. PnL: 0.";

function fakeWriter() {
  const inserted: TvPositionEvent[] = [];
  const writer: TvPositionWriter = {
    resolveOwnerUserId: async () => "owner-1",
    findRecentEventId: async (userId, bodyHash, sinceIso) => {
      const found = inserted.find(
        (event) => event.user_id === userId && event.body_hash === bodyHash && event.received_at >= sinceIso,
      );
      return found?.id ?? null;
    },
    insertEvent: async (event) => { inserted.push(event); },
  };
  return { writer, inserted };
}

const post = (url: string, body: string, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", body, headers });

test("handler fails closed when the secret is not configured", async () => {
  const { writer } = fakeWriter();
  const response = await handleTvPositionWebhook(post("http://localhost/x", ENTRY_TEXT), () => writer, undefined, NOW);
  assert.equal(response.status, 503);
  const blank = await handleTvPositionWebhook(post("http://localhost/x", ENTRY_TEXT), () => writer, "  ", NOW);
  assert.equal(blank.status, 503);
});

test("handler refuses missing and wrong secrets before any write", async () => {
  const { writer, inserted } = fakeWriter();
  const noSecret = await handleTvPositionWebhook(post("http://localhost/x", ENTRY_TEXT), () => writer, SECRET, NOW);
  assert.equal(noSecret.status, 401);
  const wrong = await handleTvPositionWebhook(
    post(WRONG_URL, ENTRY_TEXT), () => writer, SECRET, NOW,
  );
  assert.equal(wrong.status, 401);
  assert.equal(inserted.length, 0);
});

test("handler accepts the secret as a URL query param and stages the default text ping", async () => {
  const { writer, inserted } = fakeWriter();
  const response = await handleTvPositionWebhook(
    post(AUTHED_URL, ENTRY_TEXT), () => writer, SECRET, NOW,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { accepted: boolean; event_id: string; parse_status: string };
  assert.equal(body.accepted, true);
  assert.equal(body.parse_status, "parsed");
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].id, body.event_id);
  assert.equal(inserted[0].raw_body, ENTRY_TEXT);
  assert.equal(inserted[0].body_hash, hash(ENTRY_TEXT));
  assert.equal(inserted[0].level_hit, "entry");
  assert.equal(inserted[0].symbol, "MES");
  assert.equal(inserted[0].user_id, "owner-1");
});

test("handler accepts a JSON secret field and a stripped secret token line", async () => {
  const { writer, inserted } = fakeWriter();
  const json = await handleTvPositionWebhook(
    post("http://localhost/x", JSON.stringify({ secret: "s3cret", ticker: "MES1!", direction: "long", level: "entry", price: 7215, qty: 6 })),
    () => writer, SECRET, NOW,
  );
  assert.equal(json.status, 200);

  const withTokenLine = `${ENTRY_TEXT}\nsecret: s3cret`;
  const text = await handleTvPositionWebhook(post("http://localhost/x", withTokenLine), () => writer, SECRET, NOW);
  assert.equal(text.status, 200);
  assert.equal(inserted.length, 2);
  // The token line never reaches storage.
  assert.equal(inserted[1].raw_body, ENTRY_TEXT);
  assert.ok(!inserted[1].raw_body.includes("s3cret"));
});

test("handler stores an unparseable body raw instead of dropping it", async () => {
  const { writer, inserted } = fakeWriter();
  const response = await handleTvPositionWebhook(
    post(AUTHED_URL, "total garbage ping"), () => writer, SECRET, NOW,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { parse_status: string };
  assert.equal(body.parse_status, "unparsed");
  assert.equal(inserted[0].raw_body, "total garbage ping");
  assert.equal(inserted[0].parse_status, "unparsed");
});

test("handler rejects a stale carried event time and accepts a fresh one", async () => {
  const { writer, inserted } = fakeWriter();
  const stale = JSON.stringify({ secret: "s3cret", ticker: "MES1!", direction: "long", level: "entry", price: 7215, time: new Date(NOW - 10 * 60_000).toISOString() });
  const staleResponse = await handleTvPositionWebhook(post("http://localhost/x", stale), () => writer, SECRET, NOW);
  assert.equal(staleResponse.status, 422);
  const fresh = JSON.stringify({ secret: "s3cret", ticker: "MES1!", direction: "long", level: "entry", price: 7215, time: new Date(NOW).toISOString() });
  const freshResponse = await handleTvPositionWebhook(post("http://localhost/x", fresh), () => writer, SECRET, NOW);
  assert.equal(freshResponse.status, 200);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].event_time, new Date(NOW).toISOString());
});

test("handler treats an identical redelivery inside the window as the same ping", async () => {
  const { writer, inserted } = fakeWriter();
  const first = await handleTvPositionWebhook(post(AUTHED_URL, ENTRY_TEXT), () => writer, SECRET, NOW);
  const firstBody = await first.json() as { event_id: string };
  const second = await handleTvPositionWebhook(post(AUTHED_URL, ENTRY_TEXT), () => writer, SECRET, NOW + 60_000);
  const secondBody = await second.json() as { duplicate: boolean; event_id: string };
  assert.equal(second.status, 200);
  assert.equal(secondBody.duplicate, true);
  assert.equal(secondBody.event_id, firstBody.event_id);
  assert.equal(inserted.length, 1);
});

// ---------------------------------------------------------------- owner resolution

test("owner resolution: a configured owner wins over several live token holders", () => {
  // Production's split journals: more than one user holds a live agent token.
  const holders = ["gmail-sandbox-user", "proton-user", "proton-user"];
  assert.equal(resolveTvPositionOwner("proton-user", holders), "proton-user");
  assert.equal(resolveTvPositionOwner("  proton-user  ", holders), "proton-user");
});

test("owner resolution: a configured id holding no live token fails closed", () => {
  assert.equal(resolveTvPositionOwner("no-such-user", ["gmail-sandbox-user", "proton-user"]), null);
  assert.equal(resolveTvPositionOwner("proton-user", []), null);
});

test("owner resolution: without a configured owner, exactly one distinct holder wins", () => {
  assert.equal(resolveTvPositionOwner(null, ["only-user", "only-user"]), "only-user");
  assert.equal(resolveTvPositionOwner("", ["only-user"]), "only-user");
  assert.equal(resolveTvPositionOwner("   ", ["only-user"]), "only-user");
});

test("owner resolution: without a configured owner, zero or several holders fail closed", () => {
  assert.equal(resolveTvPositionOwner(null, []), null);
  assert.equal(resolveTvPositionOwner(null, ["gmail-sandbox-user", "proton-user"]), null);
});

test("handler answers 503 and stages nothing when the owner cannot be resolved", async () => {
  const { writer, inserted } = fakeWriter();
  writer.resolveOwnerUserId = async () => null;
  const response = await handleTvPositionWebhook(post(AUTHED_URL, ENTRY_TEXT), () => writer, SECRET, NOW);
  assert.equal(response.status, 503);
  const body = await response.json() as { error: string };
  assert.equal(body.error, "Position event owner could not be resolved");
  assert.equal(inserted.length, 0);
});

// ---------------------------------------------------------------- reducer

function ev(id: string, levelHit: "entry" | "target" | "stop", price: number, receivedAt: string, pnl: number | null = null): TvPositionEvent {
  return {
    id, user_id: "owner-1", received_at: receivedAt, event_time: null, source_format: "tv_text",
    raw_body: `ping ${id}`, body_hash: hash(`ping ${id}`), parse_status: "parsed",
    ticker: "MES1!", symbol: "MES", direction: "LONG", level_hit: levelHit, price, qty: 6, pnl,
  };
}

test("reducer folds a clean win and a clean loss", () => {
  const win = reduceTvPositionEvents([
    ev("e1", "entry", 7215, "2026-12-08T16:00:00.000Z"),
    ev("e2", "target", 7235, "2026-12-08T17:00:00.000Z", 600),
  ]);
  assert.equal(win.length, 1);
  assert.equal(win[0].status, "closed_target");
  assert.equal(win[0].entry_price, 7215);
  assert.equal(win[0].exit_price, 7235);
  assert.equal(win[0].pnl, 600);
  assert.equal(win[0].ambiguous, false);

  const loss = reduceTvPositionEvents([
    ev("e1", "entry", 7215, "2026-12-08T16:00:00.000Z"),
    ev("e2", "stop", 7205, "2026-12-08T16:30:00.000Z", -300),
  ]);
  assert.equal(loss[0].status, "closed_stop");
  assert.equal(loss[0].pnl, -300);
});

test("reducer flags an exit with no entry as an orphan", () => {
  const lifecycles = reduceTvPositionEvents([ev("e1", "target", 7235, "2026-12-08T17:00:00.000Z", 600)]);
  assert.equal(lifecycles.length, 1);
  assert.equal(lifecycles[0].status, "orphan_exit");
  assert.equal(lifecycles[0].entry_price, null);
  assert.deepEqual(lifecycles[0].flags, ["orphan_exit"]);
});

test("reducer treats a restarted alert's second entry as a refresh, not a second trade", () => {
  const lifecycles = reduceTvPositionEvents([
    ev("e1", "entry", 7215, "2026-12-08T16:00:00.000Z"),
    ev("e2", "entry", 7215, "2026-12-08T16:05:00.000Z"),
    ev("e3", "target", 7235, "2026-12-08T17:00:00.000Z", 600),
  ]);
  assert.equal(lifecycles.length, 1);
  assert.equal(lifecycles[0].status, "closed_target");
  assert.deepEqual(lifecycles[0].event_ids, ["e1", "e2", "e3"]);
  assert.ok(lifecycles[0].flags.includes("duplicate_entry_refreshed"));
});

test("reducer opens a new lifecycle for an entry after a close, even at the same levels", () => {
  const lifecycles = reduceTvPositionEvents([
    ev("e1", "entry", 7215, "2026-12-08T16:00:00.000Z"),
    ev("e2", "target", 7235, "2026-12-08T16:30:00.000Z", 600),
    ev("e3", "entry", 7215, "2026-12-08T17:00:00.000Z"),
    ev("e4", "stop", 7205, "2026-12-08T17:20:00.000Z", -300),
  ]);
  assert.equal(lifecycles.length, 2);
  assert.equal(lifecycles[0].status, "closed_target");
  assert.equal(lifecycles[1].status, "closed_stop");
  assert.equal(lifecycles[1].entry_event_id, "e3");
});

test("reducer flags an entry and exit inside the same minute as ambiguous", () => {
  const lifecycles = reduceTvPositionEvents([
    ev("e1", "entry", 7215, "2026-12-08T16:00:10.000Z"),
    ev("e2", "target", 7235, "2026-12-08T16:00:45.000Z", 600),
  ]);
  assert.equal(lifecycles[0].status, "closed_target");
  assert.equal(lifecycles[0].ambiguous, true);
  assert.ok(lifecycles[0].flags.includes("ambiguous_same_minute"));
});

// ---------------------------------------------------------------- records API boundary

test("the records API reads staged events but refuses to create, edit or delete them", async () => {
  const adapter = createLocalAdapter({ kind: "mock", store: createMemoryKeyValueStore(), candles: createMemoryCandleStore(), owner: "owner-1" });
  const commands = createJournalCommands(adapter.repositories, "owner-1");
  const staged = ev("e1", "entry", 7215, "2026-12-08T16:00:00.000Z");
  // The storage layer accepts the row (that is the webhook's door); the command layer is the wall.
  const put = await adapter.repositories.tv_position_events.put("owner-1", staged);
  assert.equal(put.ok, true);
  const listed = await commands.list("tv_position_events");
  assert.equal(listed.ok, true);
  assert.equal(listed.ok && listed.value.length, 1);
  assert.equal(listed.ok && listed.value[0].level_hit, "entry");

  const created = await commands.create("tv_position_events", { ...staged, id: "e2" });
  assert.equal(created.ok, false);
  assert.equal(!created.ok && created.error.code, "forbidden");
  const updated = await commands.update("tv_position_events", "e1", { price: 7000 });
  assert.equal(updated.ok, false);
  assert.equal(!updated.ok && updated.error.code, "forbidden");
  const removed = await commands.remove("tv_position_events", "e1");
  assert.equal(removed.ok, false);
  assert.equal(!removed.ok && removed.error.code, "forbidden");
});

// ---------------------------------------------------------------- production bodies (2026-12-09)

// The seven bodies production actually holds: two synthetic fixtures written from TV's
// documented example, then five real pings. The last one — the real stop — was stored
// UNPARSED by the documented-example parser ("Stop level" is two words; the old level slot
// matched one token), which left its lifecycle open. These fixtures pin the real wording.
const PRODUCTION_BODIES = [
  "MES1!, 1m long position, price hits En at 7215. Qty: 6. PnL: 0.",
  "MES1!, 1m long position, price hits TP at 7235. Qty: 6. PnL: 120.",
  "MES1!, 1 long position, price hits Entry at 7249.5. Qty: 4. PnL: —",
  "MES1!, 1 long position, price hits Entry at 7249.5. Qty: 6.5. PnL: —",
  "MES1!, 1 long position, price hits Entry at 7246.5. Qty: 6.5. PnL: —",
  "MES1!, 1 long position, price hits Entry at 7251. Qty: 8. PnL: —",
  "MES1!, 1 long position, price hits Stop level at 7243.5. Qty: 8. PnL: -300.00",
] as const;

test("parser reads every body production holds, including the real stop wording", () => {
  const expected = [
    { levelHit: "entry", price: 7215, qty: 6, pnl: 0 },
    { levelHit: "target", price: 7235, qty: 6, pnl: 120 },
    { levelHit: "entry", price: 7249.5, qty: 4, pnl: null },
    { levelHit: "entry", price: 7249.5, qty: 6.5, pnl: null },
    { levelHit: "entry", price: 7246.5, qty: 6.5, pnl: null },
    { levelHit: "entry", price: 7251, qty: 8, pnl: null },
    { levelHit: "stop", price: 7243.5, qty: 8, pnl: -300 },
  ];
  PRODUCTION_BODIES.forEach((body, i) => {
    const parsed = parseTvPositionBody(body);
    assert.equal(parsed.parseStatus, "parsed", body);
    assert.equal(parsed.sourceFormat, "tv_text", body);
    assert.equal(parsed.ticker, "MES1!", body);
    assert.equal(parsed.symbol, "MES", body);
    assert.equal(parsed.direction, "LONG", body);
    assert.equal(parsed.levelHit, expected[i].levelHit, body);
    assert.equal(parsed.price, expected[i].price, body);
    assert.equal(parsed.qty, expected[i].qty, body);
    assert.equal(parsed.pnl, expected[i].pnl, body);
  });

  // The two-word target wording maps the same way, and a negative decimal PnL parses.
  const target = parseTvPositionBody("MES1!, 1 long position, price hits Target level at 7271. Qty: 8. PnL: 300.00");
  assert.equal(target.parseStatus, "parsed");
  assert.equal(target.levelHit, "target");
  assert.equal(target.price, 7271);
  assert.equal(target.pnl, 300);
});

test("reducer reparses a stored unparsed row from its raw body and closes the lifecycle", () => {
  // Bodies 3-6 as they were staged (parsed), then body 7 as production actually stored it:
  // parse_status "unparsed", every parsed field null — only the raw body carries the truth.
  const staged = (id: string, body: string, receivedAt: string): TvPositionEvent => {
    const parsed = parseTvPositionBody(body);
    return {
      id, user_id: "owner-1", received_at: receivedAt, event_time: null,
      source_format: parsed.sourceFormat, raw_body: body, body_hash: hash(body),
      parse_status: parsed.parseStatus, ticker: parsed.ticker, symbol: parsed.symbol,
      direction: parsed.direction, level_hit: parsed.levelHit, price: parsed.price,
      qty: parsed.qty, pnl: parsed.pnl,
    };
  };
  const stopAsStored: TvPositionEvent = {
    id: "r5", user_id: "owner-1", received_at: "2026-12-09T17:31:00.000Z", event_time: null,
    source_format: "raw", raw_body: PRODUCTION_BODIES[6], body_hash: hash(PRODUCTION_BODIES[6]),
    parse_status: "unparsed", ticker: null, symbol: null, direction: null,
    level_hit: "unknown", price: null, qty: null, pnl: null,
  };
  const lifecycles = reduceTvPositionEvents([
    staged("r1", PRODUCTION_BODIES[2], "2026-12-09T17:08:44.000Z"),
    staged("r2", PRODUCTION_BODIES[3], "2026-12-09T17:08:54.000Z"),
    staged("r3", PRODUCTION_BODIES[4], "2026-12-09T17:12:00.000Z"),
    staged("r4", PRODUCTION_BODIES[5], "2026-12-09T17:20:00.000Z"),
    stopAsStored,
  ]);
  // Four entry pings (alert restarts as the box was dragged) refresh ONE lifecycle;
  // the reparsed stop then closes it.
  assert.equal(lifecycles.length, 1);
  assert.equal(lifecycles[0].status, "closed_stop");
  assert.equal(lifecycles[0].entry_price, 7251);
  assert.equal(lifecycles[0].exit_price, 7243.5);
  assert.equal(lifecycles[0].exit_event_id, "r5");
  assert.equal(lifecycles[0].pnl, -300);
  assert.equal(lifecycles[0].qty, 8);
  assert.deepEqual(lifecycles[0].event_ids, ["r1", "r2", "r3", "r4", "r5"]);
  assert.ok(lifecycles[0].flags.includes("duplicate_entry_refreshed"));
  assert.ok(lifecycles[0].flags.includes("entry_price_changed"));
  // The stored row itself is never mutated by the reparse.
  assert.equal(stopAsStored.parse_status, "unparsed");
  assert.equal(stopAsStored.level_hit, "unknown");
});
