"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { AgentActivityBanner } from "./AgentActivityBanner";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { getAccountsState, useAccounts } from "@/lib/accounts-store";
import { scopedAgentActivityNotices, unseenAgentTrades, type AgentActivityNotice } from "@/lib/agent-activity-notice";
import { getPrefs, setPrefs, usePrefs } from "@/lib/prefs";
import { useJournal } from "@/lib/store";
import { WORKSPACE_HOME, resolveLandingDecision, workspaceForPath, workspaceTabSelection, type WorkspaceId } from "@/lib/workspace-state";
import { resolveWorkspaceViews } from "@/lib/prefs-sanitize";

/**
 * Below the top bar: the workspace switcher, and a quiet notice when the agent has logged trades. Opening MogMine at
 * Today lands where you last worked (docs/30 §3.3), once per page load; a later tap on Today stays on Today.
 */
export function WorkspaceBar() {
  const pathname = usePathname();
  const router = useRouter();
  const prefs = usePrefs();
  const journal = useJournal();
  const accounts = useAccounts();
  const workspace = prefs.activeWorkspace ?? "trading";
  const landed = useRef(false);
  /** The landing redirect in flight: until it arrives, "/" must not mark Trading as the active workspace. */
  const landingTo = useRef<string | null>(null);

  useEffect(() => {
    if (landed.current) return;
    landed.current = true;
    if (pathname !== "/") return;
    const saved = getPrefs();
    const decision = resolveLandingDecision({ hasPriorLaunch: true, resume: saved.workspaceResume, accounts: getAccountsState().accounts });
    if (decision.workspace === "trading") return;
    landingTo.current = WORKSPACE_HOME[decision.workspace];
    router.replace(landingTo.current);
  }, [pathname, router]);

  // A workspace's own screen makes it the active workspace.
  useEffect(() => {
    if (landingTo.current) {
      if (pathname !== landingTo.current) return;
      landingTo.current = null;
    }
    const owner = workspaceForPath(pathname);
    if (owner && owner !== getPrefs().activeWorkspace) setPrefs({ activeWorkspace: owner });
  }, [pathname]);

  const activity = journal.hydrated && accounts.hydrated
    ? scopedAgentActivityNotices(
        unseenAgentTrades(journal.trades, prefs.agentActivitySeenAt),
        accounts.accounts,
        new Set(),
        workspace === "lab" ? null : workspace,
      )
    : { notices: [], otherWorkspaceCount: 0 };
  const notices = activity.notices;
  const acknowledge = () => setPrefs({ agentActivitySeenAt: new Date().toISOString() });
  const view = (notice: AgentActivityNotice) => {
    acknowledge();
    // Viewing is explicit: open that account's trades in its workspace. The write destination never changes.
    const target: WorkspaceId = notice.workspace ?? (workspace === "lab" ? "trading" : workspace);
    const views = resolveWorkspaceViews(getPrefs());
    const next = notice.accountId && notice.workspace ? { ...views, [notice.workspace]: [notice.accountId] } : views;
    setPrefs({ activeWorkspace: target, viewByWorkspace: next });
    router.push("/feed");
  };

  return (
    <div className="workspace-bar">
      <WorkspaceSwitcher workspace={workspaceTabSelection(pathname, workspace)} onWorkspaceChange={(next) => {
        setPrefs({ activeWorkspace: next });
        router.push(WORKSPACE_HOME[next]);
      }} />
      {(notices.length > 0 || activity.otherWorkspaceCount > 0) && (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 240px", minWidth: 0 }}>
            <AgentActivityBanner notices={notices} otherWorkspaceCount={activity.otherWorkspaceCount} onView={view} />
          </div>
          <button type="button" className="btn-ghost" style={{ minHeight: 44 }} onClick={acknowledge} aria-label="Dismiss agent activity">Dismiss</button>
        </div>
      )}
    </div>
  );
}
