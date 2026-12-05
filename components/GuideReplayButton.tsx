"use client";

import { guideForRoute } from "@/lib/guides/registry";

export function GuideReplayButton({ route }: { route: string }) {
  if (!guideForRoute(route)?.length) return null;
  return <button type="button" className="btn-secondary guide-replay-button" aria-label="Replay the guide for this page" onClick={() => window.dispatchEvent(new CustomEvent("mogmine:guide-replay", { detail: { route } }))}>Guide</button>;
}
