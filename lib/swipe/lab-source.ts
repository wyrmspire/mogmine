// The signed-in browser's read of its swipe decks for the Swipe Lab page.
import { chooseAdapter } from "../persistence/select.ts";
import type { SwipeLabDeck } from "./lab-read.ts";

const TIMEOUT_MS = 15_000;

/** "signed-out" also covers a build with no database. */
export async function loadSwipeLabDecks(): Promise<SwipeLabDeck[] | "signed-out" | "error"> {
  if (chooseAdapter(process.env.NEXT_PUBLIC_PERSISTENCE_ADAPTER) !== "supabase") return "signed-out";
  try {
    const { getBrowserSupabaseClient } = await import("../persistence/supabase-client.ts");
    const session = (await getBrowserSupabaseClient().auth.getSession()).data.session;
    if (!session) return "signed-out";
    const res = await fetch("/api/v1/swipe/lab", { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Authorization: `Bearer ${session.access_token}` } });
    const body = await res.json().catch(() => null) as { data?: unknown } | null;
    return res.ok && Array.isArray(body?.data) ? body.data as SwipeLabDeck[] : "error";
  } catch {
    return "error";
  }
}
