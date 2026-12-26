#!/usr/bin/env node
// Swipe trainer deck seed (MogSort proposals/2026-12-25-trainer-durable-store-design.md):
// insert the deck row first (the attachment pipeline's swipe_decks owner
// check requires the mogmine_swipe_decks row to exist), upload one real
// deck's pictures through the docs/35 attachment pipeline
// (owner_type "swipe_decks"), then insert the immutable card rows
// the durable-store migration creates. Run AFTER the migration is applied
// targeted-only and the PR is deployed. Never run against a made-up deck:
// the demo wall below refuses demo/made-up/practice/fake/sample deck ids
// and demo card ids, matching the schema checks.
//
// Usage:
//   node scripts/swipe-deck-seed.mjs <deck.json> --dry-run   # validate + print the plan only
//   MOGMINE_API_BASE=https://<the deployed app> \
//   MOGMINE_AGENT_TOKEN=<token> SUPABASE_URL=https://<project>.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=<server-only key> \
//   node scripts/swipe-deck-seed.mjs <deck.json>
//
// Idempotent: attachment ids and row inserts are deterministic per
// (deck_id, deck_version, card_id), and inserts use on-conflict-do-nothing.
//
// Pacing / repair (2026-12-25, from the calls-v1 seed incidents): the agent
// API rate-limits (429) at roughly 100 fast cards, and a mid-loop crash can
// leave a storage object uploaded but never confirmed, so the next run's
// upload-begin fails 503 "already exists". The seed therefore paces agent
// calls (SEED_DELAY_MS, default 1100 ms between cards), retries 429s with
// exponential backoff (SEED_MAX_RETRIES, default 4), and treats an
// already-exists upload-begin as a repair: skip the upload, confirm the
// existing object directly.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const DEMO_DECK = /^(demo|made[-_]?up|practice|fake|sample)([-_:]|$)/i;
const DEMO_CARD = /^demo([-_:]|$)/i;
const VERDICTS = ["something_here", "nothing_here", "cant_tell"];
const FORBIDDEN = new Set(["direction", "side", "outcome", "label", "labels", "pnl", "win", "loss", "result", "answer", "move_points", "points", "target_hit", "stop_hit", "exit_reason"]);

export function computeDeckVersion(manifest) {
  // Keep in sync with lib/swipe-deck-import.ts computeDeckVersion.
  const canonical = JSON.stringify({
    deck_id: manifest.deck_id,
    deck_kind: manifest.deck_kind,
    question: manifest.question,
    verdicts: manifest.verdicts,
    reason_required_on: manifest.reason_required_on,
    cards: manifest.cards.map((c) => ({
      card_id: c.card_id,
      caption: c.caption,
      session_date: c.session_date ?? null,
      story: c.story ?? null,
      picture_sha256: c.picture_sha256,
      ...(c.wide_picture_sha256 ? { wide_picture_sha256: c.wide_picture_sha256 } : {}),
    })),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function checkNoLeaks(obj, where) {
  if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (FORBIDDEN.has(k.toLowerCase())) throw new Error(`forbidden outcome field '${k}' on ${where}`);
      checkNoLeaks(v, where);
    }
  }
}

export async function loadDeck(deckFile) {
  const deck = JSON.parse(await readFile(deckFile, "utf8"));
  if (deck.picture_base !== "deck_file") throw new Error("deck picture_base must be 'deck_file'");
  if (deck.deck_kind !== "swipe") throw new Error("deck_kind must be 'swipe'");
  if (JSON.stringify(deck.verdicts) !== JSON.stringify(VERDICTS)) throw new Error("deck verdicts changed");
  if (deck.reason_required_on !== "something_here") throw new Error("reason_required_on must be 'something_here'");
  if (typeof deck.deck_id !== "string" || !deck.deck_id) throw new Error("deck_id missing");
  if (DEMO_DECK.test(deck.deck_id)) throw new Error(`deck_id '${deck.deck_id}' is a made-up deck: the durable store refuses it`);
  if (!Array.isArray(deck.cards) || deck.cards.length === 0) throw new Error("deck has no cards");
  const base = path.dirname(path.resolve(deckFile));
  const cards = [];
  for (const card of deck.cards) {
    if (DEMO_CARD.test(String(card.card_id ?? ""))) throw new Error(`card_id '${card.card_id}' is a made-up card: the durable store refuses it`);
    checkNoLeaks(card, `card '${card.card_id}'`);
    const resolved = path.resolve(base, card.picture);
    const bytes = await readFile(resolved).catch(() => { throw new Error(`card '${card.card_id}' picture not resolvable: ${card.picture}`); });
    if (!(await stat(resolved)).isFile()) throw new Error(`card '${card.card_id}' picture is not a file`);
    // Optional: the same moment zoomed out, stored in the card's wide_attachment_id.
    const widePath = typeof card.wide_picture === "string" && card.wide_picture ? path.resolve(base, card.wide_picture) : null;
    const wide = widePath && await readFile(widePath).catch(() => { throw new Error(`card '${card.card_id}' picture not resolvable: ${card.wide_picture}`); });
    cards.push({
      card_id: card.card_id, caption: card.caption,
      session_date: typeof card.session_date === "string" ? card.session_date : null,
      story: typeof card.story === "string" ? card.story : null,
      picture_file: path.basename(resolved), picture_path: resolved,
      picture_sha256: createHash("sha256").update(bytes).digest("hex"),
      picture_byte_size: bytes.length,
      ...(wide ? { wide_picture_path: widePath, wide_picture_sha256: createHash("sha256").update(wide).digest("hex") } : {}),
    });
  }
  const manifest = { deck_id: deck.deck_id, deck_kind: deck.deck_kind, question: deck.question, verdicts: deck.verdicts, reason_required_on: deck.reason_required_on, cards };
  return { ...manifest, deck_version: computeDeckVersion(manifest) };
}

/** Deterministic UUID from a text key, so re-running the seed reuses the same attachment ids. */
export function deterministicUuid(key) {
  const h = createHash("sha256").update(key, "utf8").digest();
  h[6] = (h[6] & 0x0f) | 0x40;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Milliseconds to wait between cards so the agent API is not rate-limited. Dial: SEED_DELAY_MS. */
export function parseSeedDelayMs(raw, fallback = 1100) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`SEED_DELAY_MS must be a non-negative number, got '${raw}'`);
  return Math.floor(n);
}

/** Exponential backoff for a rate-limit retry: base, 2x, 4x, ... capped at 30s. */
export function backoffMs(attempt, base = 1000) {
  return Math.min(base * 2 ** attempt, 30000);
}

export function isRateLimitError(err) {
  return /\(429\)|status[^0-9]*429|too many requests|rate.?limit/i.test(String(err?.message ?? err));
}

export function isAlreadyExistsError(err) {
  const m = String(err?.message ?? err);
  return /already exists/i.test(m) || (/\(503\)/.test(m) && /exist/i.test(m));
}

export const sleepMs = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** Run fn, retrying rate-limit failures with backoff; any other error is final. */
export async function withRateLimitRetry(fn, { retries = 4, sleep = sleepMs, onRetry = null } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (err) {
      if (!isRateLimitError(err) || attempt >= retries) throw err;
      const wait = backoffMs(attempt);
      if (onRetry) onRetry(attempt, wait, err);
      await sleep(wait);
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const deckFile = process.argv[2];
  const dryRun = process.argv.includes("--dry-run");
  if (!deckFile) { console.error("Pass the deck JSON file."); process.exit(2); }
  const deck = await loadDeck(deckFile);
  console.log(`deck ${deck.deck_id} version ${deck.deck_version}: ${deck.cards.length} cards`);
  for (const [i, card] of deck.cards.entries()) {
    console.log(`  ${i + 1}. ${card.card_id} ${card.picture_file} sha256 ${card.picture_sha256.slice(0, 12)}… attachment ${deterministicUuid(`${deck.deck_id}:${deck.deck_version}:${card.card_id}:phone`)}`);
  }
  if (dryRun) { console.log("Dry run: nothing uploaded, nothing inserted."); process.exit(0); }

  const base = process.env.MOGMINE_API_BASE, token = process.env.MOGMINE_AGENT_TOKEN;
  const supabaseUrl = process.env.SUPABASE_URL, serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !token || !supabaseUrl || !serviceKey) {
    console.error("Set MOGMINE_API_BASE, MOGMINE_AGENT_TOKEN, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or pass --dry-run).");
    process.exit(2);
  }
  const seedDelayMs = parseSeedDelayMs(process.env.SEED_DELAY_MS);
  const seedRetries = Math.max(0, Number(process.env.SEED_MAX_RETRIES ?? 4) || 0);
  console.log(`Pacing: ${seedDelayMs} ms between cards, up to ${seedRetries} rate-limit retries per call.`);
  const agentPost = async (route, body) => withRateLimitRetry(async () => {
    const res = await fetch(`${base}${route}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) throw new Error(`${route} failed (${res.status}): ${JSON.stringify(json)}`);
    return json.data;
  }, { retries: seedRetries, onRetry: (a, wait) => console.log(`rate-limited on ${route}; retry ${a + 1} after ${wait} ms`) });
  const rest = async (table, rows) => {
    const res = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, "content-type": "application/json", prefer: "resolution=ignore-duplicates" },
      body: JSON.stringify(rows),
    });
    if (!res.ok) throw new Error(`insert into ${table} failed (${res.status}): ${await res.text()}`);
  };
  // The deck row needs the owner's user id: read it from the first card's
  // attachment owner check is not enough, so the operator passes it.
  const userId = process.env.MOGMINE_OWNER_USER_ID;
  if (!userId) { console.error("Set MOGMINE_OWNER_USER_ID to the deck owner's auth user id."); process.exit(2); }

  await rest("mogmine_swipe_decks", [{ user_id: userId, deck_id: deck.deck_id, deck_version: deck.deck_version, deck_kind: deck.deck_kind, question: deck.question, verdicts: deck.verdicts, reason_required_on: deck.reason_required_on, card_count: deck.cards.length }]);

  const upload = async (card, file, slot) => {
    const bytes = await readFile(file);
    const id = deterministicUuid(`${deck.deck_id}:${deck.deck_version}:${card.card_id}:${slot}`);
    const common = { owner_type: "swipe_decks", owner_id: `${deck.deck_id}:${deck.deck_version}`, id, mime_type: "image/png", byte_size: bytes.length, captured_at: new Date().toISOString() };
    let begun;
    try {
      begun = await agentPost("/api/v1/attachments/upload", common);
    } catch (err) {
      if (!isAlreadyExistsError(err)) throw err;
      // Repair: a crashed earlier run uploaded the object but never
      // confirmed it. Skip the upload and confirm what is already there.
      console.log(`${card.card_id}: storage object already exists (crashed earlier run?); confirming directly.`);
      begun = { status: "ready" };
    }
    if (begun.status !== "ready") {
      const put = await fetch(`${supabaseUrl}/storage/v1/object/upload/sign/${begun.bucket}/${begun.path}?token=${begun.signed_token ?? begun.token ?? ""}`, { method: "PUT", headers: { "content-type": "image/png", "x-upsert": "false" }, body: bytes });
      if (!put.ok) throw new Error(`signed upload for ${path.basename(file)} failed (${put.status})`);
    }
    return (await agentPost("/api/v1/attachments/confirm", { ...common, label: card.caption })).attachment_id;
  };

  const cardRows = [];
  for (const [i, card] of deck.cards.entries()) {
    const attachmentId = await upload(card, card.picture_path, "phone");
    let wideId = null;
    if (card.wide_picture_path) {
      await sleepMs(seedDelayMs);
      wideId = await upload(card, card.wide_picture_path, "wide");
    }
    cardRows.push({
      user_id: userId, deck_id: deck.deck_id, deck_version: deck.deck_version, card_id: card.card_id,
      card_order: i, caption: card.caption, session_date: card.session_date, story: card.story,
      picture_file: card.picture_file, picture_sha256: card.picture_sha256, picture_byte_size: card.picture_byte_size,
      attachment_id: attachmentId, wide_attachment_id: wideId,
    });
    console.log(`${card.card_id} -> attachment ${attachmentId}${wideId ? ` and ${wideId}` : ""}`);
    await sleepMs(seedDelayMs);
  }
  await rest("mogmine_swipe_cards", cardRows);
  console.log(`Seeded deck ${deck.deck_id} version ${deck.deck_version} (${cardRows.length} cards). No judgments were recorded.`);
}
