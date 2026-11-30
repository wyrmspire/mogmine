"use client";

import { useEffect, useState } from "react";
import { StrategyLabWorkspace } from "./StrategyLabWorkspace";
import { getPrefs, hydratePrefs, setPrefs } from "@/lib/prefs";
import { DEFAULT_WORKSPACE_RESUME, type WorkspaceResumeState } from "@/lib/workspace-state";

/**
 * Strategy Lab with workspace resume (W10-B7 props, wired by the integrator): opens the project, recipe, run and tab
 * last worked on, and remembers changes so landing can return here. Waits for prefs so the first project is right.
 */
export function StrategyLabRoute() {
  const [resume, setResume] = useState<WorkspaceResumeState["lab"] | null | undefined>(undefined);
  useEffect(() => {
    hydratePrefs();
    const prefs = getPrefs();
    if (prefs.activeWorkspace !== "lab") setPrefs({ activeWorkspace: "lab" });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- prefs live in the browser; read once after mount.
    setResume(prefs.workspaceResume?.lab ?? null);
  }, []);
  if (resume === undefined) return <div className="sl-skeleton" role="status" aria-label="Loading Strategy Lab" />;
  return (
    <StrategyLabWorkspace
      initialResume={resume ?? undefined}
      onResumeChangeAction={(lab) => {
        const current = getPrefs().workspaceResume ?? DEFAULT_WORKSPACE_RESUME;
        setPrefs({ activeWorkspace: "lab", workspaceResume: { ...current, lastWorkspace: "lab", lab } });
      }}
    />
  );
}
