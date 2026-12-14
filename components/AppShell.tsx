"use client";

import { SECTION_GROUPS, inSection } from "./SectionNav";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect } from "react";
import { AddTradeSheet } from "./AddTradeSheet";
import { AgentKeysLink } from "./AgentKeysLink";
import { HomeScreenHint } from "./HomeScreenHint";
import { SignOutButton } from "./SignOutButton";
import { hydratePrefs, setPrefs, usePrefs } from "@/lib/prefs";
import { hydrateWeekReviews } from "@/lib/week-reviews-store";
import { sumAttentionCounts } from "@/lib/attention-counts";
import { AccountViewPicker } from "./AccountViewPicker";
import { useAttentionCounts } from "./useAttentionCounts";
import { WorkspaceBar } from "./WorkspaceBar";
import { WORKSPACE_HOME } from "@/lib/workspace-state";
import { hydratePracticeSessions } from "@/lib/practice-sessions-store";
import { hydrateJournalEntries } from "@/lib/journal-entries-store";
import { hydrateGoals } from "@/lib/goals-store";
import { hydrateMemories } from "@/lib/memories-store";
import { hydrateJournal, useJournal } from "@/lib/store";
import { useHeaderSaveLabel } from "./useSaveLabel";
import { remoteSyncEnabled } from "@/lib/persistence/store-sync";

// NEXT_PUBLIC_* values are inlined at build time, so this is a constant in the browser bundle (#190).
const REMOTE_SYNC = remoteSyncEnabled();
import { hydrateMood } from "@/lib/mood-store";
import { hydrateAccounts } from "@/lib/accounts-store";
import { hydrateChallenges } from "@/lib/challenge-store";
import { hydratePlaybooks } from "@/lib/playbooks-store";
import { hydrateTagRegistry } from "@/lib/tag-registry-store";
import { hydratePlans } from "@/lib/plans-store";
import { hydrateDrills } from "@/lib/drills-store";
import { hydrateCalls } from "@/lib/calls-store";
import { hydrateDailyReviews } from "@/lib/daily-review-store";
import { hydrateStoragePersist } from "@/lib/storage-persist";
import { dismissToast, useToast } from "@/lib/toast";
import { useBarStoreAutoTopUp } from "@/lib/strategy-lab/use-lab-persistence";
import { openAddTrade, useOnline, useUi } from "@/lib/ui";
import { GuideOverlay } from "./GuideOverlay";

const icons = {
  today: <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>,
  feed: <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>,
  review: <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="3.5" width="12" height="15" rx="2.5" /><path d="M9 21h6M9.5 11l2 2 3.5-4" /></svg>,
  tune: <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></svg>,
  shield: <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6l7-3z" /></svg>,
};

const NAV = [
  { href: "/", label: "Today", icon: icons.today },
  { href: "/journal", label: "Journal", icon: icons.feed },
  { href: "/review", label: "Review", icon: icons.review },
  { href: "/tune", label: "Tune", icon: icons.tune },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const journal = useJournal();
  const prefs = usePrefs();
  const ui = useUi();
  const toast = useToast();
  const online = useOnline();
  const save = useHeaderSaveLabel(journal.saveState);
  useBarStoreAutoTopUp(journal.trades, journal.hydrated, online);

  useLayoutEffect(() => { hydratePrefs(); hydrateJournal(); hydrateMood(); hydrateAccounts(); hydrateChallenges(); hydratePlaybooks(); hydrateTagRegistry(); hydratePlans(); hydrateDrills(); hydrateCalls(); hydrateDailyReviews(); hydratePracticeSessions(); hydrateJournalEntries(); hydrateGoals(); hydrateMemories(); hydrateWeekReviews(); void hydrateStoragePersist(); }, []);

  // A primary tab stays lit across its section group (SectionNav): Journal ⊃ Trades, Review ⊃ Development, Memory.
  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    const group = href === "/journal" ? SECTION_GROUPS.journal : href === "/review" ? SECTION_GROUPS.review : null;
    return group ? group.some((item) => inSection(pathname, item.href)) : pathname.startsWith(href);
  };
  // The first tab is the active workspace's home: Today (Trading), Session (Practice) or Lab.
  const workspace = prefs.activeWorkspace ?? "trading";
  const home = { href: WORKSPACE_HOME[workspace], label: workspace === "trading" ? "Today" : workspace === "practice" ? "Session" : "Lab", icon: icons.today };
  const nav = [home, ...NAV.slice(1)];
  // Attention badges (Wave 25 Lane E): a red bubble per area whose number is the count of things
  // waiting in that area. Zero — or not yet known — renders nothing, and a bubble clears only when
  // the underlying work is done. Review aggregates its section group (Review + Memory).
  const attention = useAttentionCounts();
  const renderBadge = (count: number | null, describe: (n: number) => string) => (count != null && count > 0
    ? <span className="badge"><span aria-hidden="true">{count > 99 ? "99+" : count}</span><span className="visually-hidden">{`, ${describe(count)}`}</span></span>
    : null);
  const homeBadge = renderBadge(attention.system_warnings, (n) => `${n} system ${n === 1 ? "warning needs" : "warnings need"} attention`);
  const journalBadge = renderBadge(attention.untagged_trades, (n) => `${n} ${n === 1 ? "trade is" : "trades are"} missing a playbook`);
  const reviewBadge = renderBadge(
    sumAttentionCounts(attention.unreviewed_trades, attention.unreviewed_plans, attention.memory_candidates),
    (n) => `${n} ${n === 1 ? "item waits" : "items wait"} for review`,
  );
  const badgeForItem = (item: (typeof nav)[number]) => (item === home ? homeBadge : item.href === "/journal" ? journalBadge : item.href === "/review" ? reviewBadge : null);

  // The drill is one thing at a time: no menus, account picker or add button around it.
  if (pathname === "/scenario") {
    return (
      <div className="shell shell-bare">
        <Link href="/" className="shell-back">← MogMine</Link>
        <main id="main-content" tabIndex={-1}>{children}</main>
      </div>
    );
  }

  return (
    <div className="shell">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <header className="topbar" role="banner">
        <Link href="/" className="brand" aria-label="MogMine, Today" style={{ flexShrink: 0 }}><span className="brand-gem" aria-hidden="true">M</span><span>MOGMINE</span></Link>
        <nav className="topnav" aria-label="Desktop navigation">
          {nav.map((item) => <Link key={item.href} href={item.href} style={{ minHeight: 44, minWidth: 44 }} aria-current={isActive(item.href) ? "page" : undefined}>{item.label}{badgeForItem(item)}</Link>)}
        </nav>
        <span className="topbar-spacer" />
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, flexShrink: 1 }}>
          <AccountViewPicker />
          <span className="save-status" data-state={save.state} role="status" title={save.title} style={{ minWidth: 0, overflow: "hidden" }}>
            <i aria-hidden="true" style={{ flexShrink: 0 }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{save.text}</span>
          </span>
          <button type="button" className="icon-button" style={{ minHeight: 44, minWidth: 44 }} aria-pressed={prefs.shield} aria-label={prefs.shield ? "Shield mode on: dollars hidden. Tap to show dollars." : "Shield mode off. Tap to hide dollars."} title="Shield mode: hide dollars and size" onClick={() => setPrefs({ shield: !prefs.shield })}>{icons.shield}</button>
          <button type="button" className="icon-button topbar-add-desktop" style={{ minHeight: 44, minWidth: 44 }} onClick={openAddTrade} aria-label="Add trade" data-guide="add-trade">＋</button>
          <AgentKeysLink />
          <SignOutButton />
        </div>
      </header>

      <WorkspaceBar />
      <HomeScreenHint />
      {!online && <div className="banner warn" role="status">{REMOTE_SYNC ? "You are offline. Changes are saved on this device and sync when you're back." : "You are offline. Trades and notes on this device stay readable; new market data waits."}</div>}

      <main id="main-content" tabIndex={-1} role="main">{children}</main>

      <nav className="dock" aria-label="Bottom dock navigation">
        {nav.slice(0, 2).map((item) => <Link key={item.href} href={item.href} style={{ minHeight: 44, minWidth: 44 }} aria-current={isActive(item.href) ? "page" : undefined}>{item.icon}<span>{item.label}</span>{badgeForItem(item)}</Link>)}
        <button type="button" className="dock-add" style={{ minHeight: 44, minWidth: 44 }} onClick={openAddTrade} aria-label="Add trade" data-guide="add-trade"><span className="plus" aria-hidden="true">＋</span></button>
        {nav.slice(2).map((item) => <Link key={item.href} href={item.href} style={{ minHeight: 44, minWidth: 44 }} aria-current={isActive(item.href) ? "page" : undefined}>{item.icon}<span>{item.label}</span>{badgeForItem(item)}</Link>)}
      </nav>

      {ui.addOpen && <AddTradeSheet />}
      {toast && (
        <div className={`toast ${toast.actionLabel ? "" : "plain"}`} role="status" key={toast.id}>
          {toast.message}
          {toast.actionLabel && <button style={{ minHeight: 44, minWidth: 44 }} onClick={() => { toast.onAction?.(); dismissToast(); }}>{toast.actionLabel}</button>}
        </div>
      )}
      <GuideOverlay />
    </div>
  );
}
