// The journal backup file (`JournalBackup`, version 1): build it, read it back, and validate every record on the way in.
// Moved out of lib/store.ts (#190) to keep the store under the file-length target. The code is unchanged except:
// `buildBackup` takes its trades as an argument (the old default read the store, which would be an import cycle).
import { DEMO_TRADE_IDS } from "./fixtures.ts";
import { sanitizePracticeSessions, type PracticeSession } from "./practice-sessions.ts";
import { sanitizeJournalEntries, type JournalEntry } from "./journal-entries.ts";
import { sanitizeGoals, type Goal } from "./goals.ts";
import { sanitizeWeekReviews, type WeekReview } from "./week-reviews.ts";
import { sanitizeMemoryEntries, type MemoryEntry } from "./memory.ts";
import { sanitizeResearchProject, type ResearchProject } from "./strategy-lab/projects.ts";
import { sanitizeAccountsBackup } from "./accounts-store.ts";
import type { AccountsBackup } from "./accounts-store.ts";
import { sanitizeChallengesBackup } from "./challenge-store.ts";
import type { ChallengeDefinition } from "./challenges.ts";
import { sanitizeMoodBackup } from "./mood-store.ts";
import type { MoodBackup } from "./mood-store.ts";
import { sanitizePlansBackup } from "./plans-store.ts";
import { sanitizeDrillsBackup } from "./drills-store.ts";
import { sanitizeDailyReviewsBackup } from "./daily-review-sanitize.ts";
import type { DailyReview } from "./daily-review.ts";
import { sanitizeCallsBackup } from "./calls-store.ts";
import type { CallsBackup } from "./calls-store.ts";
import type { DrillRecord } from "./drills.ts";
import type { PlanningSession } from "./plans.ts";
import { playbooksDifferFromSeeds, sanitizePlaybooksBackup } from "./playbooks-store.ts";
import type { Playbook } from "./playbooks.ts";
import { sanitizeTagRegistry, tagRegistryDiffersFromSeeds } from "./tag-registry.ts";
import type { TagRegistry } from "./tag-registry.ts";
import type { Prefs } from "./prefs.ts";
import { normalizeTrade } from "./trades.ts";
import type { Candle, ChecklistItem, TradeDirection, TradeRecord } from "./trades.ts";

/** Newest entry first. Shared with the store, which keeps the journal in this order. */
export const byNewest = (a: TradeRecord, b: TradeRecord) => Date.parse(b.entry_time) - Date.parse(a.entry_time);

export type LegacyTrade = Partial<TradeRecord> & { candles?: Candle[] };

/**
 * Attachment metadata as covered by a backup (docs/35 §4, D-017): one entry per stored row in
 * `mogmine_plan_attachments`. The backup holds the METADATA only — original image objects are never
 * exported — so every entry here is also reported in `missing_objects` when a backup is read back.
 */
export interface AttachmentBackupMeta {
  id: string;
  owner_type: string;
  owner_id: string;
  kind: string;
  storage_path: string;
  mime_type: string;
  byte_size: number;
  label: string;
  timeframe?: string | null;
  captured_at: string;
  /** Chart-render manifest (chart_render rows only), kept as part of the metadata. */
  manifest?: unknown;
}

const ATTACHMENT_BACKUP_OWNER_TYPES = ["plans", "journal_entries", "daily_reviews", "week_reviews", "goals", "memories", "playbooks"] as const;
const ATTACHMENT_BACKUP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates backup attachment metadata. Unusable entries are dropped, never repaired into existence. */
export function sanitizeAttachmentBackup(value: unknown): AttachmentBackupMeta[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: AttachmentBackupMeta[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !ATTACHMENT_BACKUP_UUID.test(r.id)) continue;
    if (typeof r.owner_type !== "string" || !(ATTACHMENT_BACKUP_OWNER_TYPES as readonly string[]).includes(r.owner_type)) continue;
    if (typeof r.owner_id !== "string" || !r.owner_id) continue;
    if (typeof r.storage_path !== "string" || !r.storage_path) continue;
    if (typeof r.mime_type !== "string" || !r.mime_type) continue;
    if (typeof r.byte_size !== "number" || !Number.isSafeInteger(r.byte_size) || r.byte_size <= 0) continue;
    if (typeof r.captured_at !== "string" || !Number.isFinite(Date.parse(r.captured_at))) continue;
    out.push({
      id: r.id, owner_type: r.owner_type, owner_id: r.owner_id,
      kind: typeof r.kind === "string" ? r.kind : "chart_screenshot",
      storage_path: r.storage_path, mime_type: r.mime_type, byte_size: r.byte_size,
      label: typeof r.label === "string" ? r.label.slice(0, 80) : "Chart Screenshot",
      timeframe: typeof r.timeframe === "string" ? r.timeframe.slice(0, 20) : null,
      captured_at: r.captured_at,
      ...(r.manifest && typeof r.manifest === "object" && !Array.isArray(r.manifest) ? { manifest: r.manifest } : {}),
    });
  }
  return out;
}

/**
 * The attachment objects a backup does NOT contain (docs/35 §4): every stored row's object (metadata is
 * exported, originals are not), every cloud-backed plan attachment in the file, and every attachment id a
 * journal entry points at. Restore reports these as `missing_objects` instead of claiming the images came back.
 */
export function missingAttachmentObjects(input: {
  attachments?: readonly AttachmentBackupMeta[];
  plans?: readonly PlanningSession[];
  journal_entries?: readonly JournalEntry[];
}): string[] {
  const missing = new Set<string>();
  for (const meta of input.attachments ?? []) missing.add(meta.id);
  for (const plan of input.plans ?? []) {
    for (const att of plan.attachments ?? []) {
      if (att.storage_path && !att.local_data_url) missing.add(att.id);
    }
  }
  for (const entry of input.journal_entries ?? []) {
    for (const id of entry.attachment_ids) missing.add(id);
  }
  return [...missing];
}

export interface JournalBackup {
  app: "mogmine";
  version: 1;
  exportedAt: string;
  /** Backups store the trade journal only. Candles sit in IndexedDB and are re-fetched from Yahoo when a chart opens (samples use offline fixture bars). */
  includesCandles: false;
  /** Attachment METADATA is covered (`attachments` below); the original image objects are never exported (docs/35 §4). */
  includesAttachmentObjects: false;
  trades: TradeRecord[];
  /** Original invalid records, kept separate from the working journal and never normalized. */
  quarantined?: unknown[];
  prefs?: Partial<Prefs>;
  /** Mood Shape records, spoke registry and candidates (docs/18). Absent in older backups. */
  mood?: MoodBackup;
  /** Accounts and balance checks (docs/21). Absent in older backups. */
  accounts?: AccountsBackup;
  /** Trading challenges (docs/17). Absent in older backups. */
  challenges?: ChallengeDefinition[];
  /** The trader's playbooks, archived included (R-07a). Absent in older backups. */
  playbooks?: Playbook[];
  /** Planning sessions and revisions (PS-1, docs/24). Absent in older backups. */
  plans?: PlanningSession[];
  /** Drill answers (CD-2b). Absent in older backups. */
  drills?: DrillRecord[];
  /** Discretionary calls and prompt dismissals (DC-2). Absent in older backups. */
  calls?: CallsBackup;
  /** Daily reviews (docs/06 §2.1). Absent in older backups, which leave the device's reviews untouched. */
  daily_reviews?: DailyReview[];
  /** Setup and execution tag definitions (PL-3). Absent in older backups, which leave the device's tags untouched. */
  tag_registry?: TagRegistry;
  /** W10-B5 Practice passes. Absent in older backups, which leave the device's sessions untouched. */
  practice_sessions?: PracticeSession[];
  /** W10-B7 Strategy Lab research projects. Absent in older backups. */
  lab_projects?: ResearchProject[];
  /** W12 learning loop. Absent in older backups, which leave the device's copies untouched. */
  journal_entries?: JournalEntry[];
  goals?: Goal[];
  week_reviews?: WeekReview[];
  memories?: MemoryEntry[];
  /** Stored attachment rows (metadata only — see `includesAttachmentObjects`). Absent in older backups. */
  attachments?: AttachmentBackupMeta[];
}

export type ParseBackupResult =
  | { ok: true; trades: TradeRecord[]; quarantined?: unknown[]; prefs?: Partial<Prefs>; mood?: MoodBackup; accounts?: AccountsBackup; challenges?: ChallengeDefinition[]; playbooks?: Playbook[]; plans?: PlanningSession[]; drills?: DrillRecord[]; calls?: CallsBackup; daily_reviews?: DailyReview[]; tag_registry?: TagRegistry; practice_sessions?: PracticeSession[]; lab_projects?: ResearchProject[]; journal_entries?: JournalEntry[]; goals?: Goal[]; memories?: MemoryEntry[]; week_reviews?: WeekReview[]; attachments?: AttachmentBackupMeta[]; /** Attachment ids whose image objects are NOT in this file (docs/35 §4). */ missing_objects?: string[]; realCount: number; sampleCount: number; exportedAt: string | null }
  | { ok: false; error: string };

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidTime(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Number.isFinite(Date.parse(value));
}

function sanitizeChecklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== "string" || typeof candidate.label !== "string") return [];
    return [{ id: candidate.id, label: candidate.label, checked: candidate.checked === true }];
  });
}

/** An open record has both exit fields null; any other record (closed or legacy, no status) needs both (R-03). */
function hasValidExit(item: LegacyTrade): boolean {
  if (item.status === "open") return item.exit_time == null && item.exit_price == null;
  if (item.status !== undefined && item.status !== "closed") return false;
  return isValidTime(item.exit_time) && isFiniteNumber(item.exit_price);
}

function parseTradeItem(raw: unknown): TradeRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as LegacyTrade;
  if (
    typeof item.id !== "string" || !item.id.trim() ||
    typeof item.symbol !== "string" || !item.symbol.trim() ||
    !isValidTime(item.entry_time) ||
    !hasValidExit(item) ||
    !isFiniteNumber(item.entry_price) ||
    (item.direction !== "LONG" && item.direction !== "SHORT")
  ) {
    return null;
  }
  const rest = { ...item };
  delete rest.candles;
  const isSample = typeof rest.is_sample === "boolean" ? rest.is_sample : DEMO_TRADE_IDS.has(item.id);
  const quickTags = Array.isArray(rest.quick_tags) ? rest.quick_tags.filter((tag): tag is string => typeof tag === "string") : [];
  const sparkline = Array.isArray(rest.sparkline) ? rest.sparkline.filter(isFiniteNumber) : [];
  const stopLoss = isFiniteNumber(rest.stop_loss_price) ? rest.stop_loss_price : null;
  const plannedTarget = isFiniteNumber(rest.planned_target_price) ? rest.planned_target_price : null;
  const keyLevel = isFiniteNumber(rest.key_level_price) ? rest.key_level_price : null;
  // A stored 0 or 1.5 is kept as it was saved. Its money reads as null rather than a rounded guess (issue #50).
  const quantity = isFiniteNumber(rest.quantity) ? rest.quantity : 1;
  return normalizeTrade({
    ...rest,
    id: item.id,
    symbol: item.symbol,
    direction: item.direction as TradeDirection,
    entry_time: item.entry_time,
    // hasValidExit: both present, or both null on an open trade.
    exit_time: item.exit_time ?? null,
    entry_price: item.entry_price,
    exit_price: item.exit_price ?? null,
    stop_loss_price: stopLoss,
    // R-10: kept only as a valid pair; anything else is unknown, never guessed.
    ...(isFiniteNumber(rest.initial_stop_price) && isValidTime(rest.initial_stop_set_at)
      ? { initial_stop_price: rest.initial_stop_price, initial_stop_set_at: rest.initial_stop_set_at }
      : { initial_stop_price: null, initial_stop_set_at: null }),
    planned_target_price: plannedTarget,
    key_level_price: keyLevel,
    quantity,
    note: typeof rest.note === "string" ? rest.note : "",
    playbook_id: typeof rest.playbook_id === "string" ? rest.playbook_id : null,
    account_id: typeof rest.account_id === "string" && rest.account_id ? rest.account_id : null,
    // W10: normalizeTrade validates both (a pass link needs an account; the origin is the server's create stamp).
    practice_session_id: rest.practice_session_id,
    created_by: rest.created_by,
    recorded_at: rest.recorded_at,
    quick_tags: quickTags,
    checklist_state: sanitizeChecklist(rest.checklist_state),
    pre_trade_thesis: typeof rest.pre_trade_thesis === "string" ? rest.pre_trade_thesis : "",
    management_notes: typeof rest.management_notes === "string" ? rest.management_notes : "",
    post_exit_notes: typeof rest.post_exit_notes === "string" ? rest.post_exit_notes : "",
    flagged: rest.flagged === true,
    take_again: rest.take_again === "yes" || rest.take_again === "smaller" || rest.take_again === "pass" ? rest.take_again : null,
    take_again_at: typeof rest.take_again_at === "string" ? rest.take_again_at : null,
    is_sample: isSample,
    sparkline,
    candle_source: rest.candle_source === "Yahoo Finance" || rest.candle_source === "Demo fixture" ? rest.candle_source : undefined,
  });
}

/** Build a local backup payload of the trade journal and device preferences (no candles, no secrets). */
export function buildBackup(trades: TradeRecord[], prefs?: Prefs, mood?: MoodBackup, accounts?: AccountsBackup, challenges?: ChallengeDefinition[], playbooks?: Playbook[], plans?: PlanningSession[], drills?: DrillRecord[], calls?: CallsBackup, dailyReviews?: DailyReview[], tagRegistry?: TagRegistry, quarantined?: unknown[], practiceSessions?: readonly PracticeSession[] | null, labProjects?: readonly ResearchProject[] | null, journalEntries?: readonly JournalEntry[] | null, goals?: readonly Goal[] | null, memories?: readonly MemoryEntry[] | null, weekReviews?: readonly WeekReview[] | null, attachments?: readonly AttachmentBackupMeta[] | null): JournalBackup {
  const cleanTrades = trades.map((trade) => {
    const rest: TradeRecord & { candles?: Candle[] } = { ...trade };
    delete rest.candles;
    return normalizeTrade({ ...rest, is_sample: rest.is_sample ?? DEMO_TRADE_IDS.has(trade.id) });
  });
  return {
    app: "mogmine",
    version: 1,
    exportedAt: new Date().toISOString(),
    includesCandles: false,
    includesAttachmentObjects: false,
    trades: cleanTrades,
    ...(quarantined?.length ? { quarantined } : {}),
    ...(prefs ? { prefs } : {}),
    ...(mood ? { mood } : {}),
    ...(accounts ? { accounts } : {}),
    ...(challenges ? { challenges } : {}),
    ...(playbooks ? { playbooks } : {}),
    ...(plans ? { plans } : {}),
    ...(drills ? { drills } : {}),
    ...(calls && (calls.calls.length || calls.dismissals.length) ? { calls } : {}),
    ...(dailyReviews && dailyReviews.length ? { daily_reviews: dailyReviews } : {}),
    ...(tagRegistry ? { tag_registry: tagRegistry } : {}),
    ...(practiceSessions && practiceSessions.length ? { practice_sessions: [...practiceSessions] } : {}),
    ...(labProjects && labProjects.length ? { lab_projects: [...labProjects] } : {}),
    ...(journalEntries && journalEntries.length ? { journal_entries: [...journalEntries] } : {}),
    ...(goals && goals.length ? { goals: [...goals] } : {}),
    ...(weekReviews && weekReviews.length ? { week_reviews: [...weekReviews] } : {}),
    ...(memories && memories.length ? { memories: [...memories] } : {}),
    ...(attachments && attachments.length ? { attachments: [...attachments] } : {}),
  };
}

/** Validate and normalize a backup JSON string before touching the journal. */
export function parseBackupFile(rawText: string): ParseBackupResult {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: "This file is empty." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Not a valid JSON backup file." };
  }

  let rawTrades: unknown[];
  let quarantined: unknown[] | undefined;
  let rawPrefs: Partial<Prefs> | undefined;
  let mood: MoodBackup | undefined;
  let accounts: AccountsBackup | undefined;
  let challenges: ChallengeDefinition[] | undefined;
  let playbooks: Playbook[] | undefined;
  let plans: PlanningSession[] | undefined;
  let drills: DrillRecord[] | undefined;
  let calls: CallsBackup | undefined;
  let dailyReviews: DailyReview[] | undefined;
  let practiceSessions: PracticeSession[] | undefined;
  let labProjects: ResearchProject[] | undefined;
  let journalEntries: JournalEntry[] | undefined;
  let goals: Goal[] | undefined;
  let weekReviews: WeekReview[] | undefined;
  let memories: MemoryEntry[] | undefined;
  let attachments: AttachmentBackupMeta[] | undefined;
  let tagRegistry: TagRegistry | undefined;
  let exportedAt: string | null = null;

  if (Array.isArray(parsed)) {
    rawTrades = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if ("app" in obj && obj.app !== "mogmine") {
      return { ok: false, error: "This file is not a MogMine journal backup." };
    }
    if (!Array.isArray(obj.trades)) {
      return { ok: false, error: "Backup file is missing a trades list." };
    }
    rawTrades = obj.trades;
    if ("quarantined" in obj) {
      if (!Array.isArray(obj.quarantined)) return { ok: false, error: "Backup quarantine must be a list of raw records." };
      quarantined = obj.quarantined;
    }
    if (obj.prefs && typeof obj.prefs === "object" && !Array.isArray(obj.prefs)) {
      rawPrefs = obj.prefs as Partial<Prefs>;
    }
    mood = sanitizeMoodBackup(obj.mood) ?? undefined;
    accounts = sanitizeAccountsBackup(obj.accounts) ?? undefined;
    challenges = sanitizeChallengesBackup(obj.challenges) ?? undefined;
    playbooks = sanitizePlaybooksBackup(obj.playbooks) ?? undefined;
    plans = sanitizePlansBackup(obj.plans) ?? undefined;
    drills = sanitizeDrillsBackup(obj.drills) ?? undefined;
    calls = sanitizeCallsBackup(obj.calls) ?? undefined;
    dailyReviews = sanitizeDailyReviewsBackup(obj.daily_reviews) ?? undefined;
    practiceSessions = Array.isArray(obj.practice_sessions) ? sanitizePracticeSessions(obj.practice_sessions) : undefined;
    labProjects = Array.isArray(obj.lab_projects)
      ? obj.lab_projects.flatMap((item): ResearchProject[] => { const project = sanitizeResearchProject(item); return project ? [project] : []; })
      : undefined;
    journalEntries = Array.isArray(obj.journal_entries) ? sanitizeJournalEntries(obj.journal_entries) : undefined;
    goals = Array.isArray(obj.goals) ? sanitizeGoals(obj.goals) : undefined;
    weekReviews = Array.isArray(obj.week_reviews) ? sanitizeWeekReviews(obj.week_reviews) : undefined;
    memories = Array.isArray(obj.memories) ? sanitizeMemoryEntries(obj.memories) : undefined;
    attachments = sanitizeAttachmentBackup(obj.attachments);
    if (obj.tag_registry && typeof obj.tag_registry === "object" && !Array.isArray(obj.tag_registry)) {
      tagRegistry = sanitizeTagRegistry(obj.tag_registry);
    }
    if (typeof obj.exportedAt === "string" && Number.isFinite(Date.parse(obj.exportedAt))) {
      exportedAt = obj.exportedAt;
    }
  } else {
    return { ok: false, error: "Not a recognized MogMine backup format." };
  }

  // Seeds alone are not worth restoring; a custom or edited playbook list or tag set, challenges, plans, drill answers, calls or daily reviews are.
  if (rawTrades.length === 0 && !quarantined?.length && !challenges?.length && !plans?.length && !drills?.length && !calls && !dailyReviews?.length && !practiceSessions?.length && !labProjects?.length && !journalEntries?.length && !goals?.length && !weekReviews?.length && !memories?.length && !(playbooks && playbooksDifferFromSeeds(playbooks)) && !(tagRegistry && tagRegistryDiffersFromSeeds(tagRegistry))) {
    return { ok: false, error: "This backup file has no trades to restore." };
  }

  const trades: TradeRecord[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawTrades.length; i += 1) {
    const trade = parseTradeItem(rawTrades[i]);
    if (!trade) {
      return { ok: false, error: `Trade #${i + 1} in the file is missing required fields (id, symbol, side, times or prices).` };
    }
    if (!seenIds.has(trade.id)) {
      seenIds.add(trade.id);
      trades.push(trade);
    }
  }

  trades.sort(byNewest);
  const sampleCount = trades.filter((t) => t.is_sample).length;
  const realCount = trades.length - sampleCount;
  // Backup truth (docs/35 §4): the file carries attachment metadata, never the image objects. Say which
  // objects are missing rather than letting a restore imply the images came back.
  const missingObjects = missingAttachmentObjects({ attachments, plans, journal_entries: journalEntries });

  return { ok: true, trades, quarantined, prefs: rawPrefs, ...(mood ? { mood } : {}), ...(accounts ? { accounts } : {}), ...(challenges ? { challenges } : {}), ...(playbooks ? { playbooks } : {}), ...(plans ? { plans } : {}), ...(drills ? { drills } : {}), ...(calls ? { calls } : {}), ...(dailyReviews ? { daily_reviews: dailyReviews } : {}), ...(tagRegistry ? { tag_registry: tagRegistry } : {}), ...(practiceSessions ? { practice_sessions: practiceSessions } : {}), ...(labProjects ? { lab_projects: labProjects } : {}), ...(journalEntries ? { journal_entries: journalEntries } : {}), ...(goals ? { goals } : {}), ...(weekReviews ? { week_reviews: weekReviews } : {}), ...(memories ? { memories } : {}), ...(attachments ? { attachments } : {}), ...(missingObjects.length ? { missing_objects: missingObjects } : {}), realCount, sampleCount, exportedAt };
}
