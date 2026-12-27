// POST /swipe/decks on fakes, driven by the real loader script: one MogMine key loads a deck, and no database key is used.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { __resetAgentSessionCache } from "../agent/server-auth.ts";
import type { AgentServerDeps } from "../agent/server-auth.ts";
import { handleSwipeDeckLoad, loadSwipeDeck, parseDeckLoad } from "../agent/swipe-decks.ts";
import type { SwipeDecksDb } from "../agent/swipe-decks.ts";
import { generateAgentToken, hashAgentToken } from "../agent/tokens.ts";
import { SWIPE_VERDICTS } from "../swipe-deck-import.ts";

const OWNER = "00000000-0000-4000-8000-00000000000a";
const PIC = "00000000-0000-4000-8000-0000000000c1", WIDE = "00000000-0000-4000-8000-0000000000c2", STRAY = "00000000-0000-4000-8000-0000000000c3";
type Row = Record<string, unknown>;
const KEYS: Record<string, string[]> = { mogmine_swipe_decks: ["user_id", "deck_id", "deck_version"], mogmine_swipe_cards: ["user_id", "deck_id", "deck_version", "card_id"] };

beforeEach(() => __resetAgentSessionCache());

/** Tables that insert all or nothing and refuse a repeated key, as the database does. */
function fakeDb() {
  const tables: Record<string, Row[]> = { mogmine_swipe_decks: [], mogmine_swipe_cards: [], mogmine_plan_attachments: [] };
  const db = { from(name: string) {
    return {
      select() {
        const filters: [string, string][] = [];
        const run = async () => ({ data: tables[name].filter((r) => filters.every(([k, v]) => String(r[k]) === v)), error: null });
        const q = { eq(k: string, v: string) { filters.push([k, v]); return q; }, order: run, then: (ok: (v: unknown) => unknown) => run().then(ok) };
        return q;
      },
      async insert(sent: Row | Row[]) {
        const rows = [sent].flat(), key = (r: Row) => KEYS[name].map((k) => r[k]).join("|"), have = new Set(tables[name].map(key));
        if (rows.some((r) => have.has(key(r)))) return { data: null, error: { code: "23505" } };
        tables[name].push(...rows);
        return { data: null, error: null };
      },
    };
  } };
  return { db: db as unknown as SwipeDecksDb, tables };
}

const card = (n: number, more: Row = {}) => ({ card_id: `c${n}`, caption: `Card ${n}`, session_date: "2026-11-23", story: null, picture_file: `c${n}.png`, picture_sha256: String(n).repeat(64), picture_byte_size: 10, ...more });
const deck = (more: Row = {}) => ({ deck_id: "words-v1", deck_kind: "swipe", question: "Is this one?", verdicts: [...SWIPE_VERDICTS], reason_required_on: "something_here", cards: [card(1), card(2, { wide_picture_sha256: "a".repeat(64) })], ...more });
const pictures = { c1: { attachment_id: PIC }, c2: { attachment_id: PIC, wide_attachment_id: WIDE } };

test("a deck needs its pictures first, then stores every card once", async () => {
  const { db, tables } = fakeDb();
  const full = parseDeckLoad(deck({ attachments: pictures })), send = (load = full) => loadSwipeDeck(db, OWNER, load);
  const early = await send();
  assert.equal(!early.ok && early.status, 404);
  for (let i = 0; i < 2; i++) assert.deepEqual(await send(parseDeckLoad(deck())), { ok: true, value: { deck_id: "words-v1", deck_version: full.deck.deck_version, card_count: 2, status: "registered" } });
  assert.equal(tables.mogmine_swipe_decks.length, 1);

  tables.mogmine_plan_attachments.push({ id: PIC, owner_type: "swipe_decks", plan_id: `words-v1:${full.deck.deck_version}` }, { id: WIDE, owner_type: "swipe_decks", plan_id: `other:${full.deck.deck_version}` });
  const missing = await send();
  assert.equal(!missing.ok && missing.status, 409, "a picture uploaded to another deck does not count");
  assert.equal(tables.mogmine_swipe_cards.length, 0);

  tables.mogmine_plan_attachments[1].plan_id = `words-v1:${full.deck.deck_version}`;
  for (let i = 0; i < 2; i++) { const r = await send(); assert.equal(r.ok && r.value.status, "ready"); }
  assert.deepEqual(tables.mogmine_swipe_cards.map((r) => [r.user_id, r.card_id, r.card_order, r.attachment_id, r.wide_attachment_id]), [[OWNER, "c1", 0, PIC, null], [OWNER, "c2", 1, PIC, WIDE]]);
});

test("bad decks are refused with a plain reason", () => {
  const bad: [Row, RegExp][] = [
    [{ deck_id: "demo-1" }, /made-up deck/], [{ deck_kind: "best_of" }, /deck_kind/], [{ verdicts: ["yes", "no"] }, /verdicts/], [{ cards: [] }, /cards must hold/],
    [{ cards: [card(1), card(1)] }, /share a card_id/], [{ cards: [card(1, { outcome: "win" })] }, /outcome/], [{ cards: [card(1, { story: "It hit the target." })] }, /leaks/],
    [{ cards: [card(1, { picture_sha256: "x" })] }, /picture_sha256/], [{ deck_version: "0".repeat(64) }, /does not match/],
    [{ attachments: { c1: { attachment_id: PIC } } }, /c2/], [{ attachments: { ...pictures, c2: { attachment_id: PIC } } }, /wide_attachment_id/], [{ attachments: { ...pictures, c9: { attachment_id: STRAY } } }, /not in the deck/],
  ];
  for (const [change, why] of bad) assert.throws(() => parseDeckLoad(deck(change)), why);
  assert.throws(() => parseDeckLoad(null), /JSON object/);
});

async function server(scopes: string[]) {
  const { token } = generateAgentToken(), token_hash = await hashAgentToken(token), { db, tables } = fakeDb();
  const one = (row: Row) => { const q = { eq: () => q, maybeSingle: async () => ({ data: row, error: null }), then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [row], error: null }).then(ok) }; return q; };
  const session = { access_token: "a", refresh_token: "r", expires_at: 4_102_444_800 };
  const deps = {
    env: { url: "https://example.supabase.co", anonKey: "anon", serviceKey: "service", adapter: "supabase" },
    admin: {
      from(table: string) { assert.doesNotMatch(table, /swipe/, "the service role must not write the deck"); return { select: () => one({ id: "tok", user_id: OWNER, scopes, revoked_at: null, token_hash }), update: () => one({}), insert: async () => ({ error: null }) }; },
      auth: { admin: { getUserById: async () => ({ data: { user: { email: "owner@example.test" } }, error: null }), generateLink: async () => ({ data: { properties: { hashed_token: "h" } }, error: null }) } },
    },
    anon: { auth: { verifyOtp: async () => ({ data: { session }, error: null }), refreshSession: async () => ({ data: null, error: { message: "none" } }) } },
    userClient: () => db, now: () => Date.parse("2026-12-26T12:00:00Z"),
  } as unknown as AgentServerDeps;
  const uploaded: string[] = [];
  const http = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks), reply = (data: unknown) => res.end(JSON.stringify({ ok: true, data }));
    if (req.method === "PUT") { uploaded.push(req.url!); return res.end(); }
    const body = JSON.parse(raw.toString());
    if (req.url === "/api/v1/attachments/upload") return reply({ status: "pending", upload_url: `http://${req.headers.host}/put/${body.id}` });
    if (req.url === "/api/v1/attachments/confirm") { tables.mogmine_plan_attachments.push({ id: body.id, owner_type: body.owner_type, plan_id: body.owner_id }); return reply({ attachment_id: body.id }); }
    const out = await handleSwipeDeckLoad(new Request("https://mogmine.test/api/v1/swipe/decks", { method: "POST", headers: { authorization: req.headers.authorization ?? "" }, body: raw.toString() }), deps);
    res.statusCode = out.status;
    res.end(await out.text());
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  const dir = mkdtempSync(path.join(tmpdir(), "deck-load-")), file = path.join(dir, "deck.json");
  for (const name of ["one", "two", "two-wide"]) writeFileSync(path.join(dir, `${name}.png`), name);
  writeFileSync(file, JSON.stringify({ ...deck(), picture_base: "deck_file", cards: [{ card_id: "c1", caption: "One", picture: "one.png" }, { card_id: "c2", caption: "Two", picture: "two.png", wide_picture: "two-wide.png" }] }));
  const load = () => new Promise<{ code: number; text: string }>((done) => execFile(process.execPath, ["scripts/swipe-deck-seed.mjs", file],
    { env: { ...process.env, MOGMINE_API_BASE: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, MOGMINE_AGENT_TOKEN: token, SEED_DELAY_MS: "0" } },
    (error, stdout, stderr) => done({ code: error ? 1 : 0, text: stdout + stderr })));
  return { load, tables, uploaded, close: () => http.close() };
}

test("the loader script loads a deck with only a MogMine key, and a second run changes nothing", async () => {
  const s = await server(["read", "write"]);
  const first = await s.load(), second = await s.load();
  s.close();
  assert.match(first.text, /Loaded deck words-v1 .*\(2 cards\)/);
  assert.match(second.text, /already loaded/);
  assert.deepEqual([first.code, second.code, s.uploaded.length, s.tables.mogmine_swipe_cards.length], [0, 0, 3, 2]);
});

test("a read-only key cannot load a deck", async () => {
  const s = await server(["read"]), out = await s.load();
  s.close();
  assert.equal(out.code, 1);
  assert.match(out.text, /403.*read-only/);
  assert.equal(s.tables.mogmine_swipe_decks.length, 0);
});
