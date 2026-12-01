"use client";
// MM-W13 P1-1 (RM-P16): sub-navigation inside a primary destination. Journal holds Journal + Trades (the old Feed);
// Review holds Review, Development and Memory. The primary tab stays lit for every page in its group (AppShell).
import Link from "next/link";
import { usePathname } from "next/navigation";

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
  return (
    <div className="section-nav">
      <nav className="seg-tabs" aria-label={label}>
        {SECTION_GROUPS[group].map((item) => (
          <Link key={item.href} href={item.href} className="seg-tab" aria-current={inSection(pathname, item.href) ? "page" : undefined}>
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
