// #API-2a: GET /api/v1/vocabulary. The names an agent may use, read from the owner's live data (docs/07 §3.1).
// Pure over the command layer: no route, no SDK. Agents must take playbooks, tags and accounts from here (HR-3).
import type { PersistResult } from "../persistence/contract.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { HOUSE_RULES_VERSION } from "./house-rules.ts";
import { EXIT_REASONS, FUTURES_SPECS } from "../trades.ts";
import type { TradeExitReason } from "../trades.ts";
import { PLAN_PRESETS } from "../plans.ts";
import type { PlanPreset } from "../plans.ts";
import { PLAYBOOK_SEEDS } from "../playbooks.ts";
import { DEFAULT_TAG_REGISTRY, activeExecutionTagLabels, activeSetupTagLabels, sanitizeTagRegistry } from "../tag-registry.ts";
import type { TagDef } from "../tag-registry.ts";
import { isValidRSizeCents, resolveRSize } from "../r-size.ts";
import { JOURNAL_ENTRY_KINDS, JOURNAL_ENTRY_WORKSPACES } from "../journal-entries.ts";
import { GOAL_HORIZONS, GOAL_STATUSES, GOAL_TARGET_KINDS } from "../goals.ts";
import { MEMORY_KINDS, MEMORY_STATUSES } from "../memory.ts";
import { RECORD_REF_TYPES } from "../record-ref.ts";

/** The display zone used when the owner has not chosen one (prefs `timeZone`). */
const DEFAULT_DISPLAY_ZONE = "America/Chicago";

/** What each exit reason does to the chart and the P&L (HR-5). The labels are the app's own. */
const EXIT_EFFECTS: Record<TradeExitReason, string> = {
  target: "Exit filled at the planned target.",
  stop: "Exit filled at the working stop.",
  trail: "Exit filled at the working (moved) stop.",
  breakeven: "Exit filled at the entry price.",
  manual: "Exit filled at market, chosen by hand.",
};

export interface VocabularyPlaybook {
  id: string;
  name: string;
  rules: string[];
  archived: boolean;
}

/** An active tag with its description and playbooks (PL-3). The label is what goes in `quick_tags`. */
export interface VocabularyTag {
  label: string;
  description: string;
  playbook_ids: string[];
}

export interface VocabularyAccount {
  id: string;
  name: string;
  r_size_cents: number;
  r_size_source: "account" | "prefs";
}

export interface VocabularyPayload {
  house_rules_version: string;
  playbooks: VocabularyPlaybook[];
  setup_tags: string[];
  execution_tags: string[];
  setup_tag_details: VocabularyTag[];
  execution_tag_details: VocabularyTag[];
  accounts: VocabularyAccount[];
  default_r_size_cents: number;
  exit_reasons: Array<{ value: TradeExitReason; label: string; effect: string }>;
  symbols: Array<{ symbol: string; tick_size: number; point_value_usd: number }>;
  plan_presets: Array<{ preset: PlanPreset; name: string; anchor_ct: string | null }>;
  time: { display_zone: string; session_zone: string; session_rollover_et: string };
  /** W12: the enums for /records/journal_entries, /records/goals and /records/memories (docs/33 §4). */
  learning_loop: {
    record_ref_types: string[];
    journal_entries: { kinds: string[]; workspaces: string[] };
    goals: { horizons: string[]; statuses: string[]; target_kinds: string[]; period_formats: { month: string; week: string } };
    memories: { kinds: string[]; statuses: string[]; agent_may_write_status: "candidate" };
  };
}

const tagDetails = (defs: TagDef[]): VocabularyTag[] => defs
  .filter((def) => !def.retired)
  .map((def) => ({ label: def.label, description: def.description, playbook_ids: [...def.playbook_ids] }));

/**
 * Builds the vocabulary for the owner behind `commands`. Playbooks include archived ones (flagged, so old trades still
 * resolve), active first. Accounts are active only. Any read failure fails the whole answer.
 */
export async function buildVocabulary(commands: JournalCommands): Promise<PersistResult<VocabularyPayload>> {
  const playbooks = await commands.list("playbooks", { includeArchived: true, includeSamples: false });
  if (!playbooks.ok) return playbooks;
  const accounts = await commands.list("accounts", { includeArchived: false, includeSamples: false });
  if (!accounts.ok) return accounts;
  const stored = await commands.readSingleton("prefs");
  if (!stored.ok) return stored;
  const prefs = stored.value?.record ?? null;
  // A missing or unreadable registry (none saved yet, or the table is not migrated) answers with the seeds, never an error.
  const tags = await commands.readSingleton("tag_registry");
  const registry = tags.ok && tags.value ? sanitizeTagRegistry(tags.value.record) : DEFAULT_TAG_REGISTRY;

  const defaultRSizeCents = resolveRSize({ account_id: null }, [], prefs).cents;
  const ordered = playbooks.value.length > 0 ? playbooks.value : PLAYBOOK_SEEDS;
  const playbookRows = [...ordered]
    .sort((a, b) => Number(a.archived === true) - Number(b.archived === true))
    .map((playbook) => ({
      id: playbook.id,
      name: playbook.name,
      rules: playbook.checklist_rules.map((rule) => rule.label),
      archived: playbook.archived === true,
    }));

  return {
    ok: true,
    value: {
      house_rules_version: HOUSE_RULES_VERSION,
      playbooks: playbookRows,
      setup_tags: activeSetupTagLabels(registry),
      execution_tags: activeExecutionTagLabels(registry),
      setup_tag_details: tagDetails(registry.setup),
      execution_tag_details: tagDetails(registry.execution),
      accounts: accounts.value.map((account) => {
        const own = isValidRSizeCents(account.r_size_cents);
        return {
          id: account.id,
          name: account.name,
          r_size_cents: own ? account.r_size_cents as number : defaultRSizeCents,
          r_size_source: own ? "account" : "prefs",
        };
      }),
      default_r_size_cents: defaultRSizeCents,
      exit_reasons: EXIT_REASONS.map((reason) => ({ value: reason.value, label: reason.label, effect: EXIT_EFFECTS[reason.value] })),
      symbols: Object.entries(FUTURES_SPECS).map(([symbol, spec]) => ({
        symbol,
        tick_size: spec.tickSize,
        point_value_usd: spec.pointValueUsd,
      })),
      plan_presets: PLAN_PRESETS.map((preset) => ({ preset: preset.preset, name: preset.name, anchor_ct: preset.beforeCt })),
      time: {
        display_zone: prefs?.timeZone ?? DEFAULT_DISPLAY_ZONE,
        session_zone: "America/New_York",
        session_rollover_et: "18:00",
      },
      learning_loop: {
        record_ref_types: [...RECORD_REF_TYPES],
        journal_entries: { kinds: [...JOURNAL_ENTRY_KINDS], workspaces: [...JOURNAL_ENTRY_WORKSPACES] },
        goals: { horizons: [...GOAL_HORIZONS], statuses: [...GOAL_STATUSES], target_kinds: [...GOAL_TARGET_KINDS], period_formats: { month: "YYYY-MM", week: "YYYY-Www" } },
        memories: { kinds: [...MEMORY_KINDS], statuses: [...MEMORY_STATUSES], agent_may_write_status: "candidate" },
      },
    },
  };
}
