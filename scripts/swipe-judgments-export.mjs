#!/usr/bin/env node
// Swipe trainer answers export: read one deck's saved answers from
// mogmine_swipe_judgments into a file the MogMech scorers read
// (mogmech.swipe_judgment_score and mogmech.swipe_judgment_compare).
// Read only: it never changes an answer.
//
// The deck is swiped blind, so by default this only counts. It writes
// answers with --out, and only when every card has one, because a partial
// file invites somebody to score it while the owner is still swiping.
//
// Usage:
//   SUPABASE_URL=https://<project>.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=<server-only key> \
//   MOGMINE_OWNER_USER_ID=<deck owner's auth user id> \
//   node scripts/swipe-judgments-export.mjs <deck_id> [--version <64 hex>] [--out answers.json]
//
// The file holds the owner's own words. Keep it out of git.
import { writeFile } from "node:fs/promises";
import path from "node:path";

const COLUMNS = "deck_id,deck_version,card_id,verdict,reason,judged_at";

/** Reads one deck. `get(table, query)` resolves to the matching rows. */
export async function readAnswers(get, { userId, deckId, version }) {
  const deckFilter = { user_id: `eq.${userId}`, deck_id: `eq.${deckId}` };
  const decks = await get("mogmine_swipe_decks", { ...deckFilter, select: "deck_version,card_count" });
  const matching = version ? decks.filter((d) => d.deck_version === version) : decks;
  if (matching.length === 0) throw new Error(`no deck '${deckId}'${version ? ` at version ${version}` : ""} for this owner`);
  if (matching.length > 1) throw new Error(`deck '${deckId}' has ${matching.length} versions; pass --version: ${matching.map((d) => d.deck_version).join(", ")}`);
  const [{ deck_version, card_count }] = matching;

  const filter = { ...deckFilter, deck_version: `eq.${deck_version}` };
  const [cards, judgments] = await Promise.all([
    get("mogmine_swipe_cards", { ...filter, select: "card_id", order: "card_order.asc" }),
    get("mogmine_swipe_judgments", { ...filter, select: COLUMNS }),
  ]);
  if (cards.length !== card_count) throw new Error(`deck '${deckId}' has ${cards.length} of its ${card_count} cards stored; the seed did not finish`);
  const byCard = new Map(judgments.map((j) => [j.card_id, j]));
  return {
    deck_id: deckId, deck_version, card_count,
    judgments: cards.flatMap((c) => byCard.get(c.card_id) ?? []),
  };
}

export const isFinished = (answers) => answers.judgments.length === answers.card_count;

export function supabaseGet(url, key, fetchImpl = fetch) {
  return async (table, query) => {
    const res = await fetchImpl(`${url}/rest/v1/${table}?${new URLSearchParams(query)}`, {
      headers: { apikey: key, authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw new Error(`read ${table} failed (${res.status})`);
    return res.json();
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = { "--version": "version", "--out": "outFile" }[argv[i]];
    if (flag) {
      if (!argv[i + 1]) throw new Error(`${argv[i]} needs a value`);
      out[flag] = argv[++i];
    } else if (argv[i].startsWith("--") || out.deckId) throw new Error(`unexpected argument '${argv[i]}'`);
    else out.deckId = argv[i];
  }
  if (!out.deckId) throw new Error("pass the deck id, for example failed-breakouts-v1");
  return out;
}

async function main() {
  const { deckId, version, outFile } = parseArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY, userId = process.env.MOGMINE_OWNER_USER_ID;
  if (!url || !key || !userId) throw new Error("set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and MOGMINE_OWNER_USER_ID");
  const answers = await readAnswers(supabaseGet(url, key), { userId, deckId, version });
  console.log(`${answers.deck_id} ${answers.deck_version.slice(0, 8)}: ${answers.judgments.length} of ${answers.card_count} cards answered`);
  if (!outFile) return;
  if (!isFinished(answers)) throw new Error("the deck is not finished, so nothing was written");
  await writeFile(outFile, `${JSON.stringify(answers, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  console.log(`Wrote ${outFile}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
