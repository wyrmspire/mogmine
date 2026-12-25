// Workspace navigation, journal read views, and explicit journal write destinations.
import { accountEnvironment, isArchivedAccount } from "./accounts.ts";
import type { TradingAccount } from "./accounts.ts";
import type { AccountView } from "./account-view.ts";

export type WorkspaceId = "trading" | "practice" | "lab";
export interface WorkspaceWriteTargets { trading: string | null; practice: string | null }
export interface WorkspaceViews { trading: AccountView; practice: AccountView }
export interface WorkspaceResumeState {
  lastWorkspace: WorkspaceId;
  practice: { accountId: string | null; sessionId: string | null; marketDate: string | null; cursorTime: string | null };
  lab: { projectId: string | null; recipeId: string | null; runId: string | null; tab: string | null };
}

export const DEFAULT_WORKSPACE_VIEWS = { trading: "real", practice: "practice" } as const satisfies WorkspaceViews;
export const DEFAULT_WORKSPACE_WRITE_TARGETS = { trading: null, practice: null } as const satisfies WorkspaceWriteTargets;
export const DEFAULT_WORKSPACE_RESUME = {
  lastWorkspace: "trading",
  practice: { accountId: null, sessionId: null, marketDate: null, cursorTime: null },
  lab: { projectId: null, recipeId: null, runId: null, tab: null },
} as const satisfies WorkspaceResumeState;

export function isWorkspaceId(value: unknown): value is WorkspaceId {
  return value === "trading" || value === "practice" || value === "lab";
}

type WorkspaceAccount = Pick<TradingAccount, "id" | "mode" | "environment" | "lifecycle"> & { archived?: boolean };

/** Resolve only the explicitly selected active account in the workspace. Lab has no journal write target. */
export function resolveActiveWriteAccount<T extends WorkspaceAccount>(
  workspace: WorkspaceId, writeTargets: WorkspaceWriteTargets | null | undefined, accounts: readonly T[],
): T | null {
  if (workspace === "lab") return null;
  const id = writeTargets?.[workspace];
  if (typeof id !== "string" || !id.trim()) return null;
  const account = accounts.find((candidate) => candidate.id === id);
  if (!account || accountEnvironment(account) !== workspace || isArchivedAccount(account)) return null;
  return account.lifecycle === undefined || account.lifecycle === "active" ? account : null;
}

export interface WorkspaceLandingInput {
  hasPriorLaunch: boolean;
  resume?: WorkspaceResumeState | null;
  accounts: readonly WorkspaceAccount[];
  explicitToday?: boolean;
}

export type WorkspaceLandingDecision =
  | { workspace: "trading"; screen: "today" }
  | { workspace: "practice"; screen: "account-directory" }
  | { workspace: "practice"; screen: "session"; resume: WorkspaceResumeState["practice"] }
  | { workspace: "lab"; screen: "projects"; resume: WorkspaceResumeState["lab"] };

/** Resolve navigation intent. Today grouping and background agent notices do not affect landing. */
export function resolveLandingDecision({ hasPriorLaunch, resume, accounts, explicitToday }: WorkspaceLandingInput): WorkspaceLandingDecision {
  if (explicitToday || !hasPriorLaunch || !resume || resume.lastWorkspace === "trading") {
    return { workspace: "trading", screen: "today" };
  }
  if (resume.lastWorkspace === "lab") {
    return { workspace: "lab", screen: "projects", resume: resume.lab };
  }
  const practice = resume.practice;
  const account = accounts.find((candidate) => candidate.id === practice.accountId);
  if (practice.sessionId && account && !isArchivedAccount(account) && accountEnvironment(account) === "practice") {
    return { workspace: "practice", screen: "session", resume: practice };
  }
  return { workspace: "practice", screen: "account-directory" };
}

/** Each workspace's home screen. Feed and Review are shared and follow the active workspace's account view. */
export const WORKSPACE_HOME: Record<WorkspaceId, string> = { trading: "/", practice: "/practice", lab: "/strategy-lab" };

/**
 * Which workspace tab the switcher should show as selected on a route. Shared screens that follow the active
 * workspace account view (Feed, Review) keep its tab. Experiences is its own room (docs/45), not a view of any
 * workspace, so no tab is selected there. Display only: the stored active workspace - and with it every account
 * read/write target - is never changed by this.
 */
export function workspaceTabSelection(pathname: string, activeWorkspace: WorkspaceId): WorkspaceId | null {
  if (pathname === "/experiences" || pathname.startsWith("/experiences/")) return null;
  return activeWorkspace;
}

/** The workspace a route belongs to; null for shared screens (Feed, Review, Tune, trades), which keep the current one. */
export function workspaceForPath(pathname: string): WorkspaceId | null {
  if (pathname === "/") return "trading";
  if (pathname.startsWith("/practice")) return "practice";
  if (pathname.startsWith("/strategy-lab")) return "lab";
  return null;
}
