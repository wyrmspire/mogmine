// The swipe trainer's store for a real deck: answers go to the owner's durable store, one request per answer.
// The made-up deck keeps its device-only store (lib/swipe-trainer-store.ts).
import type { SwipeDeckKind } from "./swipe/deck-read.ts";
import { chooseAdapter } from "./persistence/select.ts";
import { sanitizeSwipeJudgment, sanitizeSwipeJudgments } from "./swipe-trainer.ts";
import type { SwipeJudgment, SwipeTrainerDeck, SwipeVerdict } from "./swipe-trainer.ts";
import type { SwipeSaveResult, SwipeTrainerState } from "./swipe-trainer-store.ts";

const TIMEOUT_MS = 15_000;

/** Sends one request as the signed-in owner. Resolves to the HTTP status and body; rejects when nothing came back. */
export type SwipeSend = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;

/** What the screen needs from a store, whether it saves on the device or in the durable store. */
export interface SwipeAnswerStore {
  getState(): SwipeTrainerState;
  subscribe(listener: () => void): () => void;
  answer(input: { card_id: string; verdict: SwipeVerdict; reason?: string }): SwipeSaveResult | Promise<SwipeSaveResult>;
  undo(cardId: string): boolean | Promise<boolean>;
}

interface Loaded { deck: SwipeTrainerDeck; judgments: unknown }

const deckPath = (kind: SwipeDeckKind) => (kind === "swipe" ? "/api/v1/swipe/deck" : `/api/v1/swipe/deck?kind=${kind}`);
const loaded = (body: unknown): Loaded | null => (body as { data?: Loaded | null } | null)?.data ?? null;

export function createDurableSwipeStore(deck: SwipeTrainerDeck, saved: unknown, userId: string, send: SwipeSend, kind: SwipeDeckKind = "swipe"): SwipeAnswerStore {
  let state: SwipeTrainerState = { hydrated: true, judgments: sanitizeSwipeJudgments(saved, deck) };
  const listeners = new Set<() => void>();
  const set = (judgments: readonly SwipeJudgment[]) => {
    state = { hydrated: true, judgments };
    listeners.forEach((listener) => listener());
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async answer(input) {
      const { deck_id, deck_version } = deck;
      const judgment = sanitizeSwipeJudgment({ reason: "", ...input, judged_at: new Date().toISOString(), user_id: userId, deck_id, deck_version }, deck);
      if (!judgment) return "invalid";
      try {
        const { card_id, verdict, reason } = judgment;
        const sent = await send("POST", "/api/v1/swipe/judgments", { deck_id, deck_version, card_id, verdict, reason });
        if (sent.status === 200) {
          set([...state.judgments, judgment]);
          return "saved";
        }
        if (sent.status !== 409) return "not_saved";
        // Answered already, on another device or by a request whose reply was lost. Show the answer that was kept.
        const again = await send("GET", deckPath(kind));
        const now = again.status === 200 ? loaded(again.body) : null;
        if (now?.deck.deck_id === deck_id && now.deck.deck_version === deck_version) {
          set(sanitizeSwipeJudgments(now.judgments, deck));
          return "already_answered";
        }
        return "not_saved";
      } catch {
        return "not_saved";
      }
    },
    async undo(cardId) {
      try {
        const sent = await send("DELETE", "/api/v1/swipe/judgments", { deck_id: deck.deck_id, deck_version: deck.deck_version, card_id: cardId });
        if (sent.status !== 200) return false;
        set(state.judgments.filter((item) => item.card_id !== cardId));
        return true;
      } catch {
        return false;
      }
    },
  };
}

export type SwipeSource =
  | { kind: "real"; deck: SwipeTrainerDeck; store: SwipeAnswerStore }
  /** Signed out, no database, or nothing seeded: the made-up deck is the right thing to show. `signedIn` means nothing is seeded for this sign-in. */
  | { kind: "demo"; signedIn: boolean }
  /** Signed in, but the deck could not be read. Never swapped for the made-up deck, which would look like the real one. */
  | { kind: "error" };

export async function openSwipeSource(userId: string | null, send: SwipeSend, kind: SwipeDeckKind = "swipe"): Promise<SwipeSource> {
  if (!userId) return { kind: "demo", signedIn: false };
  try {
    const got = await send("GET", deckPath(kind));
    if (got.status !== 200) return { kind: "error" };
    const found = loaded(got.body);
    return found ? { kind: "real", deck: found.deck, store: createDurableSwipeStore(found.deck, found.judgments, userId, send, kind) } : { kind: "demo", signedIn: true };
  } catch {
    return { kind: "error" };
  }
}

/** The signed-in browser's source. The session is read again for each request, so a long sitting keeps a fresh token. */
export async function openBrowserSwipeSource(kind: SwipeDeckKind = "swipe"): Promise<SwipeSource> {
  if (chooseAdapter(process.env.NEXT_PUBLIC_PERSISTENCE_ADAPTER) !== "supabase") return { kind: "demo", signedIn: false };
  try {
    const { getBrowserSupabaseClient } = await import("./persistence/supabase-client.ts");
    const session = async () => (await getBrowserSupabaseClient().auth.getSession()).data.session;
    return await openSwipeSource((await session())?.user.id ?? null, async (method, path, body) => {
      const res = await fetch(path, {
        method, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${(await session())?.access_token ?? ""}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    }, kind);
  } catch {
    return { kind: "error" };
  }
}
