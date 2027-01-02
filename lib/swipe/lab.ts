// Swipe Lab: one place to manage swipes. Campaigns, ideas and observations are ordinary memory entries told apart by
// tags, so agents add them through the records API and there is no table of their own. Decks come from the swipe tables.
//   swipe-campaign     one thing to learn about him.   campaign:<slug>, deck:<deck_id>…, type:<key>…, idea:<memory id>…
//   swipe-idea         a suggested swipe.              campaign:<slug>?, type:<key>?, by:<agent>
//   swipe-observation  something learned, he replies.  campaign:<slug>, deck:<deck_id>?, cards:<n>?
// Pure: no React, no storage.
import { MEMORY_LIMITS, parseMemoryEntry, type MemoryEntry } from "../memory.ts";
import { confirmMemory, rejectMemory } from "../memory-actions.ts";
import { refuse, type Checked } from "../record-ref.ts";
import type { SwipeLabDeck } from "./lab-read.ts";
import { OBSERVATION_TAG, CAMPAIGN_TAG, IDEA_TAG } from "./lab-tags.ts";

const DEPENDS_TAG = "reply:depends";

/** Ways of asking. A key not listed here still shows, under its own name. */
export const SWIPE_TYPES: Readonly<Record<string, string>> = {
  "take-pass": "Take it or pass",
  "long-short": "Long or short",
  "first-line": "Which line gets hit first",
  "place": "Set the entry, stop and target",
  "manage": "Run the trade",
  "stop": "Where the stop goes",
  "bracket": "Good or bad stop and target",
  "real-fake": "Real chart or made up",
  "better-of-two": "Better of two",
  "odd-one-out": "Odd one out",
  "last-entry": "Last entry you would still buy",
  "idea-dies": "When the idea dies",
};
const typeLabel = (key: string) => SWIPE_TYPES[key] ?? key.replaceAll("-", " ");

export type ObservationReply = "me" | "depends" | "wrong" | null;
export interface LabObservation { entry: MemoryEntry; cards: number | null; reply: ObservationReply }
export interface LabCampaign {
  slug: string; title: string; why: string; types: string[]; decks: SwipeLabDeck[];
  state: "planned" | "waiting" | "started" | "finished";
  observations: LabObservation[];
  /** Observations kept back because a deck they touch is not finished, or not in the list: reading one could change his answers. */
  held: number;
}
export interface LabIdea { entry: MemoryEntry; types: string[]; by: string | null; campaign: string | null }
export interface SwipeLab {
  campaigns: LabCampaign[];
  /** Decks no campaign names. */
  otherDecks: SwipeLabDeck[];
  /** Ideas he has not answered, then the ones he said yes to that are not built yet. */
  ideas: LabIdea[]; wave: LabIdea[];
  types: { label: string; used: boolean }[];
}

const tagged = (entry: MemoryEntry, prefix: string) => entry.tags.filter((tag) => tag.startsWith(prefix)).map((tag) => tag.slice(prefix.length)).filter(Boolean);
const one = (entry: MemoryEntry, prefix: string) => tagged(entry, prefix)[0] ?? null;
const newest = (a: MemoryEntry, b: MemoryEntry) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0);
const done = (deck: SwipeLabDeck) => deck.answered >= deck.card_count;

function replyOf(entry: MemoryEntry): ObservationReply {
  if (entry.status === "rejected") return "wrong";
  if (entry.status === "confirmed" && entry.confirmed_by !== "agent") return "me";
  return entry.tags.includes(DEPENDS_TAG) ? "depends" : null;
}

function stateOf(decks: readonly SwipeLabDeck[]): LabCampaign["state"] {
  if (decks.length === 0) return "planned";
  if (decks.every(done)) return "finished";
  return decks.some((deck) => deck.answered > 0) ? "started" : "waiting";
}

const STATE_ORDER = { started: 0, waiting: 1, finished: 2, planned: 3 } as const;

export function buildSwipeLab(memories: readonly MemoryEntry[], decks: readonly SwipeLabDeck[]): SwipeLab {
  const live = memories.filter((entry) => !entry.archived && entry.status !== "superseded");
  const byTag = (tag: string) => live.filter((entry) => entry.tags.includes(tag)).sort(newest);
  const deckById = new Map(decks.map((deck) => [deck.deck_id, deck]));
  const finished = new Set(decks.filter(done).map((deck) => deck.deck_id));
  const observations = byTag(OBSERVATION_TAG);

  const claimed = new Set<string>();
  const built = new Set<string>();
  const used = new Set<string>();
  const seen = new Set<string>();
  const campaigns: LabCampaign[] = [];
  for (const entry of byTag(CAMPAIGN_TAG)) {
    const slug = one(entry, "campaign:");
    if (!slug || seen.has(slug) || entry.status === "rejected") continue;
    seen.add(slug);
    const mine = tagged(entry, "deck:").flatMap((id) => deckById.get(id) ?? []);
    const types = tagged(entry, "type:");
    mine.forEach((deck) => claimed.add(deck.deck_id));
    if (mine.length > 0) types.forEach((type) => used.add(type));
    tagged(entry, "idea:").forEach((id) => built.add(id));
    const about = observations.filter((item) => one(item, "campaign:") === slug);
    // A named deck missing from the list (set aside, half loaded, too old) counts as unfinished: we cannot tell, so hold.
    const shown = about.filter((item) => [...tagged(entry, "deck:"), ...tagged(item, "deck:")].every((id) => finished.has(id)));
    campaigns.push({
      slug, title: entry.title, why: entry.body, types: types.map(typeLabel), decks: mine, state: stateOf(mine), held: about.length - shown.length,
      observations: shown.map((item) => {
        const cards = Number(one(item, "cards:"));
        return { entry: item, cards: Number.isSafeInteger(cards) && cards > 0 ? cards : null, reply: replyOf(item) };
      }),
    });
  }
  campaigns.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);

  const titleOf = new Map(campaigns.map((item) => [item.slug, item.title]));
  const ideas = byTag(IDEA_TAG).filter((entry) => entry.status !== "rejected" && !built.has(entry.id)).map((entry): LabIdea => ({
    entry, types: tagged(entry, "type:").map(typeLabel), by: one(entry, "by:"), campaign: titleOf.get(one(entry, "campaign:") ?? "") ?? null,
  }));
  const otherDecks = decks.filter((deck) => !claimed.has(deck.deck_id));
  for (const deck of otherDecks) if (deck.kind !== "swipe") used.add(deck.kind);
  return {
    campaigns, otherDecks,
    ideas: ideas.filter((idea) => replyOf(idea.entry) !== "me"), wave: ideas.filter((idea) => replyOf(idea.entry) === "me"),
    types: [...new Set([...Object.keys(SWIPE_TYPES), ...used])].map((key) => ({ label: typeLabel(key), used: used.has(key) })),
  };
}

/** His answer to an observation. "Depends" keeps it open, with his words added when he gives any. */
export function replyToObservation(entry: MemoryEntry, reply: Exclude<ObservationReply, null>, now: string, words = ""): Checked<MemoryEntry> {
  if (reply === "me") return confirmMemory(entry, now);
  if (reply === "wrong") return rejectMemory(entry, now);
  const said = words.trim();
  const body = said ? `${entry.body}\n\nIt depends: ${said}` : entry.body;
  if (body.length > MEMORY_LIMITS.body) return refuse("That is too long to save. Say it in fewer words.");
  return parseMemoryEntry({ ...entry, body, tags: [...new Set([...entry.tags, DEPENDS_TAG])], updated_at: now < entry.created_at ? entry.created_at : now });
}
