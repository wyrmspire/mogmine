// Device-only store for swipe trainer answers. Nothing here reaches Supabase or EYE: the deck is made up,
// so its answers are practice taps, never evidence. Each deck version has its own localStorage key.
import { useSyncExternalStore } from "react";
import { sanitizeSwipeJudgment, sanitizeSwipeJudgments } from "./swipe-trainer.ts";
import type { SwipeJudgment, SwipeTrainerDeck, SwipeVerdict } from "./swipe-trainer.ts";
import { DEFAULT_OWNER_USER_ID } from "./trades.ts";

export type SwipeSaveResult = "saved" | "already_answered" | "invalid" | "not_saved";

export interface SwipeTrainerState { hydrated: boolean; judgments: readonly SwipeJudgment[] }

export interface SwipeTrainerStore {
  key: string;
  getState(): SwipeTrainerState;
  subscribe(listener: () => void): () => void;
  answer(input: { card_id: string; verdict: SwipeVerdict; reason?: string; judged_at?: string }): SwipeSaveResult;
  /** Take back one answer. The card becomes unanswered again. */
  undo(cardId: string): boolean;
  clear(): boolean;
}

const SERVER_STATE: SwipeTrainerState = { hydrated: false, judgments: [] };

export function createSwipeTrainerStore(deck: SwipeTrainerDeck): SwipeTrainerStore {
  const key = `mogmine-swipe-trainer-v1:${deck.deck_id}:${deck.deck_version}`;
  let state = SERVER_STATE;
  const listeners = new Set<() => void>();
  const set = (judgments: readonly SwipeJudgment[]) => {
    state = { hydrated: true, judgments };
    listeners.forEach((listener) => listener());
  };
  // Always read the saved copy before writing, so a second tab cannot overwrite an answer.
  const read = (): SwipeJudgment[] | null => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      return sanitizeSwipeJudgments(JSON.parse(raw), deck);
    } catch (error) {
      return error instanceof SyntaxError ? [] : null;
    }
  };
  // The screen moves on only after the device has the answer.
  const write = (judgments: readonly SwipeJudgment[]): boolean => {
    try {
      localStorage.setItem(key, JSON.stringify(judgments));
    } catch {
      return false;
    }
    set(judgments);
    return true;
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) set(read() ?? []);
  };
  return {
    key,
    getState: () => state,
    subscribe(listener) {
      if (listeners.size === 0) window.addEventListener("storage", onStorage);
      listeners.add(listener);
      if (!state.hydrated) set(read() ?? []);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) window.removeEventListener("storage", onStorage);
      };
    },
    answer(input) {
      const saved = read();
      if (!saved) return "not_saved";
      const judgment = sanitizeSwipeJudgment({
        reason: "", judged_at: new Date().toISOString(), ...input,
        user_id: DEFAULT_OWNER_USER_ID, deck_id: deck.deck_id, deck_version: deck.deck_version,
      }, deck);
      if (!judgment) return "invalid";
      if (saved.some((item) => item.id === judgment.id)) {
        set(saved);
        return "already_answered";
      }
      return write([...saved, judgment]) ? "saved" : "not_saved";
    },
    undo(cardId) {
      const saved = read();
      return saved !== null && write(saved.filter((item) => item.card_id !== cardId));
    },
    clear: () => write([]),
  };
}

export function useSwipeTrainer(store: Pick<SwipeTrainerStore, "getState" | "subscribe">): SwipeTrainerState {
  return useSyncExternalStore(store.subscribe, store.getState, () => SERVER_STATE);
}
