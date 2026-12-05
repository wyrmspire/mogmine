"use client";
// MM-W13 P1-1 (RM-P16): sub-navigation inside a primary destination. Journal holds Journal + Trades (the old Feed);
// Review holds Review, Development and Memory. The primary tab stays lit for every page in its group (AppShell).
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { sumAttentionCounts } from "@/lib/attention-counts";
import { useAttentionCounts } from "./useAttentionCounts";

export const SECTION_GROUPS = {
  journal: [
    { href: "/journal", label: "Journal" },
    { href: "/feed", label: "Trades" },
  ],
  review: [
    { href: "/review", label: "Review" },
    { href: "/development", label: "Development" },
    { href: "/memory", label: "Memory" },
  ],
} as const;

export type SectionGroup = keyof typeof SECTION_GROUPS;

/** True when `pathname` is `href` or below it (`/development/week/…` belongs to `/development`). */
export function inSection(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SectionNav({ group }: { group: SectionGroup }) {
  const pathname = usePathname() ?? "";
  const label = group === "journal" ? "Journal sections" : "Review sections";
  // Area badges (Wave 25 Lane E): the same attention counts as the primary tabs, per area —
  // Trades waits on unfiled playbooks, Review on unreviewed days, Memory on unconfirmed candidates.
  const attention = useAttentionCounts();
  const badgeFor = (href: string): ReactNode => {
    const count = href === "/feed"
      ? attention.untagged_trades
      : href === "/review"
        ? sumAttentionCounts(attention.unreviewed_trades, attention.unreviewed_plans)
        : href === "/memory"
          ? attention.memory_candidates
          : null;
    if (count == null || count <= 0) return null;
    const describe = href === "/feed"
      ? `${count} ${count === 1 ? "trade is" : "trades are"} missing a playbook`
      : href === "/review"
        ? `${count} ${count === 1 ? "item waits" : "items wait"} for review`
        : `${count} ${count === 1 ? "memory awaits" : "memories await"} confirmation`;
    return <span className="badge"><span aria-hidden="true">{count > 99 ? "99+" : count}</span><span className="visually-hidden">{`, ${describe}`}</span></span>;
  };
  return (
    <div className="section-nav">
      <nav className="seg-tabs" aria-label={label}>
        {SECTION_GROUPS[group].map((item) => (
          <Link key={item.href} href={item.href} className="seg-tab" aria-current={inSection(pathname, item.href) ? "page" : undefined}>
            {item.label}
            {badgeFor(item.href)}
          </Link>
        ))}
      </nav>
    </div>
  );
}
