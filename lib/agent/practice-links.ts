// HR-14 pass linking for agent writes: the auto-link fallback, validation of an explicit link, and keeping
// the pass's own trade_ids / review_id true after a write. All three read through the command layer, so the
// owner scope is the caller's; a failed lookup never blocks a write (the fallback and the sync are best-effort,
// the validation is the only refusing piece).
import type { JournalCommands } from "../commands/journal-commands.ts";
import { accountEnvironment } from "../accounts.ts";
import type { PracticeSession } from "../practice-sessions.ts";
import { sessionDate } from "../session.ts";
import type { AgentWriteWarning } from "./write-checks.ts";

/**
 * W10 (HR-14): a trade created on a Practice account without `practice_session_id` is linked to the one open
 * pass (active or paused) of that account for the trade's session date. No match or several: it saves unlinked
 * and the agent is told. A failed lookup never blocks the write.
 */
export async function linkPracticePass(
  body: Record<string, unknown>, commands: JournalCommands,
): Promise<{ body: Record<string, unknown>; warnings: AgentWriteWarning[] }> {
  const accountId = typeof body.account_id === "string" ? body.account_id : null;
  const passId = typeof body.practice_session_id === "string" ? body.practice_session_id.trim() : "";
  const entry = typeof body.entry_time === "string" ? Date.parse(body.entry_time) : Number.NaN;
  if (!accountId || passId || !Number.isFinite(entry)) return { body, warnings: [] };
  const account = await commands.read("accounts", accountId);
  if (!account.ok || accountEnvironment(account.value.record) !== "practice") return { body, warnings: [] };
  const date = sessionDate(entry);
  const listed = await commands.list("practice_sessions", { includeArchived: false, includeSamples: false });
  const open = listed.ok ? listed.value.filter((session) => session.account_id === accountId && session.market_date === date
    && (session.status === "active" || session.status === "paused")) : [];
  if (open.length === 1) {
    const [pass] = open;
    return { body: { ...body, practice_session_id: pass.id },
      warnings: [{ code: "practice_session_linked", message: `Linked to Practice session "${pass.title}" (${pass.id}) for ${date} (HR-14).` }] };
  }
  const why = !listed.ok ? "the sessions could not be read" : open.length ? `${open.length} open sessions match` : "no open session matches";
  return { body, warnings: [{ code: "practice_session_unlinked",
    message: `Saved without practice_session_id: ${why} account ${accountId} on ${date}. Send practice_session_id (HR-14).` }] };
}

/**
 * HR-14 integrity: an explicit `practice_session_id` must name a real pass of this owner whose account and
 * market date match the record being written; on a trade the pass must also still be open (not completed).
 * Returns the refusal message for the first mismatch, null when the link is valid.
 */
export async function practiceLinkProblem(
  commands: JournalCommands,
  link: { passId: string; accountId: string | null; date: string; isTrade: boolean },
): Promise<string | null> {
  const stored = await commands.read("practice_sessions", link.passId);
  if (!stored.ok) {
    return `practice_session_id "${link.passId}" does not name a Practice session of this owner. Find the pass with GET /records/practice_sessions (HR-14).`;
  }
  const session = stored.value.record;
  if (session.account_id !== link.accountId) {
    return `Practice session "${session.title}" (${session.id}) belongs to account ${session.account_id}, not ${link.accountId ?? "none"}.`;
  }
  if (session.market_date !== link.date) {
    return `Practice session "${session.title}" (${session.id}) is for ${session.market_date}, not ${link.date}.`;
  }
  if (link.isTrade && (session.status === "completed" || session.status === "archived")) {
    return `Practice session "${session.title}" (${session.id}) is ${session.status}; trades cannot be added to a completed or archived pass.`;
  }
  return null;
}

/**
 * HR-14 integrity: keep the pass's own link lists true. After a trade or review write, the pass the record
 * names gains the id (trade_ids / review_id) and the pass it left loses it. Best-effort, like the auto-link
 * lookup: a failed session update never fails the write that already landed.
 */
export async function syncPassLinks(
  commands: JournalCommands,
  change: { tradeId?: string; reviewId?: string; fromPassId: string | null; toPassId: string | null },
): Promise<void> {
  const move = async (passId: string | null, apply: (session: PracticeSession) => Record<string, unknown> | null) => {
    if (!passId) return;
    const stored = await commands.read("practice_sessions", passId);
    if (!stored.ok) return;
    const patch = apply(stored.value.record);
    if (patch) await commands.update("practice_sessions", passId, patch);
  };
  if (change.fromPassId && change.fromPassId !== change.toPassId) {
    await move(change.fromPassId, (session) => {
      const patch: Record<string, unknown> = {};
      if (change.tradeId && session.trade_ids.includes(change.tradeId)) patch.trade_ids = session.trade_ids.filter((id) => id !== change.tradeId);
      if (change.reviewId && session.review_id === change.reviewId) patch.review_id = null;
      return Object.keys(patch).length > 0 ? patch : null;
    });
  }
  if (change.toPassId) {
    await move(change.toPassId, (session) => {
      const patch: Record<string, unknown> = {};
      if (change.tradeId && !session.trade_ids.includes(change.tradeId)) patch.trade_ids = [...session.trade_ids, change.tradeId];
      if (change.reviewId && session.review_id !== change.reviewId) patch.review_id = change.reviewId;
      return Object.keys(patch).length > 0 ? patch : null;
    });
  }
}
