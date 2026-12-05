import { CONTENT_GUIDES } from "./content.ts";

export interface GuideStep {
  id: string;
  anchor: string;
  title: string;
  body: string;
}

const ENGINE_GUIDES: Record<string, GuideStep[]> = {
  // Today home: orient the trader around the daily loop.
  "/": [
    { id: "today-head", anchor: "today-head", title: "Your trading day", body: "This is your home base for the session. Use the date controls to move between trading days." },
    { id: "today-views", anchor: "today-views", title: "Today and Progress", body: "Today keeps the live session in view. Progress shows the longer-running picture." },
    { id: "today-plan", anchor: "today-plan", title: "Plan before you trade", body: "Add a short planning session here before the market moves. Capture what you expect so the review has something to compare." },
    { id: "today-warmup", anchor: "today-warmup", title: "Warm up", body: "The pre-open deck is a quick way to get your eyes on the market before you make a decision." },
    { id: "today-review", anchor: "today-review", title: "Close the loop", body: "Open Daily Review after the session to record what happened and the lesson worth carrying forward." },
  ],

  // State page: explain the scoped snapshot without overwhelming the trader.
  "/state": [
    { id: "state-head", anchor: "state-head", title: "Your current state", body: "This page is a compact snapshot of the journal, workspace, and the clocks they use." },
    { id: "state-today", anchor: "state-today", title: "Today at a glance", body: "See trading, plans, practice, lab work, and reviews in their separate scopes." },
    { id: "state-settings", anchor: "state-settings", title: "Settings that shape the view", body: "These values explain the risk and chart preferences currently used by MogMine." },
    { id: "state-health", anchor: "state-health", title: "Data health", body: "Check whether the archive, levels, and sync layers have the evidence they need." },
    { id: "state-loose", anchor: "state-loose", title: "Loose ends", body: "Use this list to spot trades, plans, or reviews that still need your attention." },
  ],
};

// The shipped registry: the engine's worked examples above, unioned with the
// Wave 26 T2 content guides (lib/guides/content.ts). The route sets do not
// overlap, so every page's guide lives in exactly one of the two maps.
export const GUIDES: Record<string, GuideStep[]> = { ...ENGINE_GUIDES, ...CONTENT_GUIDES };

export function guideForRoute(route: string): GuideStep[] | undefined {
  return GUIDES[route];
}

export function validateGuideRegistry(guides: Record<string, GuideStep[]>): string[] {
  const problems: string[] = [];
  for (const [route, steps] of Object.entries(guides)) {
    if (!route.startsWith("/")) problems.push(`Route "${route}" must start with "/".`);
    if (!Array.isArray(steps) || steps.length === 0) {
      problems.push(`Guide for "${route}" must have at least one step.`);
      continue;
    }
    const ids = new Set<string>();
    steps.forEach((step, index) => {
      if (typeof step.id !== "string" || !step.id.trim()) problems.push(`Guide "${route}" step ${index + 1} has an empty id.`);
      else if (ids.has(step.id)) problems.push(`Guide "${route}" has duplicate step id "${step.id}".`);
      else ids.add(step.id);
      for (const field of ["anchor", "title", "body"] as const) {
        if (typeof step[field] !== "string" || !step[field].trim()) problems.push(`Guide "${route}" step ${index + 1} has an empty ${field}.`);
      }
    });
  }
  return problems;
}
