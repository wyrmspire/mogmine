// W12 lane M: the agent briefing. A small, owner-scoped JSON an agent reads at the start of a conversation: house rules
// version, owner defaults, this month's and week's goals, the confirmed memories most relevant to the work at hand, how
// many candidates wait for the trader, open review work, recent journal titles, and memories past `review_after`.
// `buildBriefing` is pure; `readBriefing` reads through the owner-bound command layer only (#185a).
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { Goal, GoalTarget } from "../goals.ts";
import type { JournalEntry } from "../journal-entries.ts";
import type { MemoryEntry, MemoryScope } from "../memory.ts";
import { selectReviewQueue } from "../review-queue.ts";
import type { TradingAccount } from "../accounts.ts";
import type { TradeRecord } from "../trades.ts";
import { HOUSE_RULES_VERSION } from "./house-rules.ts";
import { UNTRUSTED_TEXT_RULE } from "./untrusted-text.ts";

export const BRIEFING_CAPS = { confirmed: 30, candidates: 5, openWork: 10, journal: 5, stale: 10, body: 500, title: 160, bytes: 20_000 } as const;

export interface BriefingFilters { workspace?: string; account_id?: string; playbook_id?: string }

export interface BriefingInput {
  nowMs: number;
  filters?: BriefingFilters;
  memories: readonly MemoryEntry[];
  goals: readonly Goal[];
  journal: readonly JournalEntry[];
  trades: readonly TradeRecord[];
  accounts: readonly TradingAccount[];
  timeZone?: string | null;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** ISO week `YYYY-Www` (UTC) and month `YYYY-MM` for an instant. */
export function currentPeriods(nowMs: number): { month: string; week: string } {
  const date = new Date(nowMs);
  const month = date.toISOString().slice(0, 7);
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { month, week: `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}` };
}

/** 0 = no scope or no conflict; higher = a closer match. -1 = the entry is scoped to something else. */
export function scopeRelevance(scope: MemoryScope, filters: BriefingFilters): number {
  let score = 0;
  for (const [field, wanted] of [["workspace", filters.workspace], ["account_id", filters.account_id], ["playbook_id", filters.playbook_id]] as const) {
    const have = scope[field];
    if (have == null || wanted == null) continue;
    if (have !== wanted) return -1;
    score += 1;
  }
  return score;
}

const toMs = (value: string): number => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T23:59:59.999Z`) : Date.parse(value));
export const isStale = (entry: MemoryEntry, nowMs: number): boolean =>
  entry.status === "confirmed" && !!entry.review_after && toMs(entry.review_after) < nowMs;

function memoryItem(entry: MemoryEntry) {
  return {
    id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title), body: clip(entry.body, BRIEFING_CAPS.body),
    body_truncated: entry.body.length > BRIEFING_CAPS.body || undefined, scope: entry.scope, version: entry.version,
    confirmed_by: entry.confirmed_by ?? "trader", review_after: entry.review_after ?? null, evidence_count: entry.evidence.length,
  };
}

const goalTargets = (targets: readonly GoalTarget[]) => targets.map((t) => ({ kind: t.kind, target: t.target, ...(t.label ? { label: t.label } : {}) }));
const goalItem = (goal: Goal) => ({ id: goal.id, period: goal.period, title: clip(goal.title, BRIEFING_CAPS.title), status: goal.status, targets: goalTargets(goal.targets) });

export function buildBriefing(input: BriefingInput) {
  const { nowMs } = input;
  const filters = input.filters ?? {};
  const periods = currentPeriods(nowMs);
  const live = input.memories.filter((entry) => !entry.archived);
  const ranked = live
    .filter((entry) => entry.status === "confirmed")
    .map((entry) => ({ entry, score: scopeRelevance(entry.scope, filters) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score || (a.entry.updated_at < b.entry.updated_at ? 1 : -1));
  const candidates = live.filter((entry) => entry.status === "candidate").sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const activeGoal = (horizon: "month" | "week", period: string) =>
    input.goals.find((goal) => !goal.archived && goal.status === "active" && goal.horizon === horizon && goal.period === period);
  const month = activeGoal("month", periods.month);
  const week = activeGoal("week", periods.week);
  const queue = selectReviewQueue(input.trades, { accounts: input.accounts });
  const journal = input.journal.filter((entry) => !entry.archived)
    .sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : -1)).slice(0, BRIEFING_CAPS.journal);

  const body = {
    generated_at: new Date(nowMs).toISOString(),
    house_rules_version: HOUSE_RULES_VERSION,
    untrusted_text_rule: UNTRUSTED_TEXT_RULE,
    filters,
    owner: { time_zone: input.timeZone ?? null },
    goals: {
      month: month ? goalItem(month) : null,
      week: week ? goalItem(week) : null,
      note: "Targets only. Compute progress from records (practice sessions, reviews, trades).",
    },
    memories: {
      confirmed: ranked.slice(0, BRIEFING_CAPS.confirmed).map((item) => memoryItem(item.entry)),
      confirmed_total: ranked.length,
      candidates_to_review: {
        count: candidates.length,
        top: candidates.slice(0, BRIEFING_CAPS.candidates).map((entry) => ({ id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title) })),
      },
    },
    open_work: { review_queue_count: queue.length, items: queue.slice(0, BRIEFING_CAPS.openWork).map((t) => ({ id: t.id, account_id: t.account_id ?? null, symbol: t.symbol, entry_time: t.entry_time })) },
    recent_journal: journal.map((entry) => ({ id: entry.id, kind: entry.kind, title: clip(entry.title ?? "", BRIEFING_CAPS.title), recorded_at: entry.recorded_at })),
    stale_memories: live.filter((entry) => isStale(entry, nowMs)).slice(0, BRIEFING_CAPS.stale)
      .map((entry) => ({ id: entry.id, kind: entry.kind, title: clip(entry.title, BRIEFING_CAPS.title), review_after: entry.review_after })),
  };
  // Keep the briefing small: drop the least relevant confirmed memories until it fits.
  while (body.memories.confirmed.length > 1 && JSON.stringify(body).length > BRIEFING_CAPS.bytes) body.memories.confirmed.pop();
  return body;
}

export type Briefing = ReturnType<typeof buildBriefing>;

const rows = <T>(result: { ok: boolean; value?: T[] }): T[] => (result.ok && result.value ? result.value : []);

/** Reads one owner's records through the bound commands and builds the briefing. A failed read yields an empty section. */
export async function readBriefing(commands: JournalCommands, nowMs: number, filters: BriefingFilters = {}): Promise<Briefing> {
  const query = { includeArchived: false, includeSamples: false } as const;
  const [memories, goals, journal, trades, accounts, prefs] = await Promise.all([
    commands.list("memories", query), commands.list("goals", query), commands.list("journal_entries", query),
    commands.list("trades", query), commands.list("accounts", { includeArchived: true, includeSamples: false }),
    commands.readSingleton("prefs"),
  ]);
  return buildBriefing({
    nowMs, filters, memories: rows(memories), goals: rows(goals), journal: rows(journal), trades: rows(trades), accounts: rows(accounts),
    timeZone: prefs.ok ? prefs.value?.record.timeZone ?? null : null,
  });
}
