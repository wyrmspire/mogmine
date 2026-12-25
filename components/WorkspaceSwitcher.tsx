"use client";

import type { WorkspaceId } from "@/lib/workspace-state";

const workspaces = [
  { id: "trading", label: "Trading" },
  { id: "practice", label: "Practice" },
  { id: "lab", label: "Lab" },
] as const;

const journalItems = [
  { id: "journal", label: "Journal" },
  { id: "review", label: "Review" },
  { id: "progress", label: "Progress" },
] as const;

const navigation = {
  trading: [{ id: "today", label: "Today" }, ...journalItems, { id: "accounts", label: "Accounts" }],
  practice: [{ id: "session", label: "Session" }, ...journalItems, { id: "challenges", label: "Challenges" }],
  lab: [
    { id: "projects", label: "Projects" },
    { id: "mark", label: "Mark" },
    { id: "recipes", label: "Recipes" },
    { id: "runs", label: "Runs" },
    { id: "validation", label: "Validation" },
    { id: "results", label: "Results" },
  ],
} as const satisfies Record<WorkspaceId, readonly { id: string; label: string }[]>;

export function workspaceNavItems(workspace: WorkspaceId): (typeof navigation)[WorkspaceId] {
  return navigation[workspace];
}

export function WorkspaceSwitcher({ workspace, onWorkspaceChange }: {
  workspace: WorkspaceId | null;
  onWorkspaceChange: (workspace: WorkspaceId) => void;
}) {
  return (
    <nav className="workspace-switcher" data-workspace={workspace ?? "none"} aria-label="Workspaces" style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {workspaces.map(({ id, label }) => (
        <button key={id} type="button" className="chip workspace-cue" data-workspace={id} aria-pressed={id === workspace}
          style={{ minHeight: 44, minWidth: 44 }} onClick={() => onWorkspaceChange(id)}>
          <span className="workspace-cue-mark" aria-hidden="true" />{label}
        </button>
      ))}
    </nav>
  );
}
