// Studio shell nav model (docs/45, Chris-approved 2026-12-13; built app-wide
// 2026-12-16). One model drives desktop sidebar, mobile dock, Home entrances
// and the More list so they can never disagree about where things live.
// Rooms are working environments; library is durable knowledge. Existing
// routes are absorbed, never renamed, so deep links keep working.
import type { AttentionCounts } from "./attention-counts.ts";

export interface StudioDestination {
  href: string;
  label: string;
  blurb: string;
  /** Honest capability state (docs/45 §8); omitted means plainly working. */
  badge?: string;
  /** Extra route prefixes that light this destination. */
  also?: readonly string[];
}

export const STUDIO_ROOMS: readonly StudioDestination[] = [
  { href: "/today", label: "Trading", blurb: "Today cockpit: plan, guardrails, day trades", also: ["/trades"] },
  { href: "/practice", label: "Practice / Training", blurb: "Practice passes, drills, challenges", also: ["/drills", "/challenges"] },
  { href: "/strategy-lab", label: "Strategy Lab", blurb: "Mechanical research and tuning", badge: "research", also: ["/tune"] },
  { href: "/experiences", label: "Experiences", blurb: "Judge, practice, be taught", also: ["/scenario"] },
  { href: "/eye", label: "Eye", blurb: "Judgment queue: agent questions, your calls, what changed" },
];

export const STUDIO_LIBRARY: readonly StudioDestination[] = [
  { href: "/playbooks", label: "Playbooks", blurb: "Living entries: examples, evidence, training" },
  { href: "/journal", label: "Journal", blurb: "Your words, trades, screenshots", also: ["/feed"] },
  { href: "/review", label: "Research / Findings", blurb: "Reviews and what the evidence says" },
  { href: "/development", label: "Development", blurb: "How understanding changed", also: ["/memory"] },
];

/** Mobile five (docs/45 §9 option A, chosen; Chris eye decides): one task at a time. */
export const STUDIO_DOCK: readonly StudioDestination[] = [
  { href: "/", label: "Home", blurb: "Where was I, what's waiting" },
  { href: "/today", label: "Today", blurb: "Trading cockpit" },
  { href: "/experiences", label: "Experiences", blurb: "Judge and practice", also: ["/scenario", "/practice/review"] },
  { href: "/inbox", label: "Inbox", blurb: "Agent work awaiting your call" },
  { href: "/more", label: "More", blurb: "Rooms and library" },
];

export function studioDestinationActive(pathname: string, dest: StudioDestination): boolean {
  if (dest.href === "/") return pathname === "/";
  const prefixes = [dest.href, ...(dest.also ?? [])];
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export interface InboxGroup {
  id: "judgment" | "ready" | "training" | "proposal";
  label: string;
  blurb: string;
  href: string;
  /** null = not yet known; never rendered as zero. */
  count: number | null;
}

/** Agent inbox grouped by ask, not by agent (docs/45 §4). Counts come from the
 *  same attention model as the nav badges; dismissing never shrinks them. */
export function inboxGroups(counts: AttentionCounts): InboxGroup[] {
  const sum = (...parts: readonly (number | null)[]): number | null =>
    parts.some((p) => p === null) ? null : parts.reduce<number>((a, p) => a + (p ?? 0), 0);
  return [
    {
      id: "judgment",
      label: "Judgment requested",
      blurb: "Unreviewed days and memories awaiting your call",
      href: "/review",
      count: sum(counts.unreviewed_trades, counts.unreviewed_plans, counts.memory_candidates),
    },
    {
      id: "ready",
      label: "Ready",
      blurb: "Finished work to look at: reviews, after-pages, findings",
      href: "/development",
      count: counts.untagged_trades,
    },
    {
      id: "training",
      label: "Training",
      blurb: "Drills and experiences queued for practice",
      href: "/experiences",
      count: null,
    },
    {
      id: "proposal",
      label: "Research proposal",
      blurb: "Ideas asking: worth pursuing?",
      href: "/strategy-lab",
      count: counts.system_warnings,
    },
  ];
}

/** Home Continue is capped at three open threads so home stays calm (docs/45 §11.4). */
export const HOME_CONTINUE_CAP = 3;

export const CAPABILITY_BADGES: readonly { label: string; state: string }[] = [
  { label: "Scenario drill", state: "local-only" },
  { label: "Scenario persistence", state: "migration prepared, not applied" },
  { label: "Practice recovery + capture", state: "proven, synthetic" },
  { label: "Agent inbox", state: "read-only groups" },
  { label: "Eye", state: "migration prepared, not applied" },
];
