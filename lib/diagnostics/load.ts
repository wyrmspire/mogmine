// Loads the owner's collections through JournalCommands and calls runDiagnostics.
import type { JournalCommands } from "../commands/journal-commands";
import type { DiagnosticsSnapshot } from "./types";
import { runDiagnostics } from "./run.ts";

export async function loadDiagnostics(
  ownerUserId: string,
  commands: JournalCommands,
  runner: typeof runDiagnostics = runDiagnostics,
  nowIso?: string,
): Promise<{ ok: boolean; error?: { code: string; message: string }; value?: DiagnosticsSnapshot }> {
  const [accounts, trades, plans, dailyReviews, practiceSessions, playbooks, prefs] = await Promise.all([
    commands.list("accounts", { includeArchived: true, includeSamples: true }),
    commands.list("trades", { includeArchived: true, includeSamples: true }),
    commands.list("plans", { includeArchived: true, includeSamples: true }),
    commands.list("daily_reviews", { includeArchived: true, includeSamples: true }),
    commands.list("practice_sessions", { includeArchived: true, includeSamples: true }),
    commands.list("playbooks", { includeArchived: true, includeSamples: true }),
    commands.readSingleton("prefs"),
  ]);

  if (!accounts.ok) return { ok: false, error: { code: "internal", message: "Failed to load accounts" } };
  if (!trades.ok) return { ok: false, error: { code: "internal", message: "Failed to load trades" } };
  if (!plans.ok) return { ok: false, error: { code: "internal", message: "Failed to load plans" } };
  if (!dailyReviews.ok) return { ok: false, error: { code: "internal", message: "Failed to load daily reviews" } };
  if (!practiceSessions.ok) return { ok: false, error: { code: "internal", message: "Failed to load practice sessions" } };
  if (!playbooks.ok) return { ok: false, error: { code: "internal", message: "Failed to load playbooks" } };
  if (!prefs.ok) return { ok: false, error: { code: "internal", message: "Failed to load prefs" } };

  const now = nowIso ?? new Date().toISOString();
  const build = process.env.VERCEL_GIT_COMMIT_SHA ?? null;

  const snapshot = runner({
    ownerUserId,
    now,
    build,
    accounts: accounts.value,
    trades: trades.value,
    plans: plans.value,
    dailyReviews: dailyReviews.value,
    practiceSessions: practiceSessions.value,
    playbooks: playbooks.value,
    prefs: prefs.value?.record ?? null,
  });

  return { ok: true, value: snapshot };
}
