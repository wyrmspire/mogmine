"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { guideForRoute, type GuideStep } from "@/lib/guides/registry";
import { filterStepsByAnchors, shouldAutoShowGuide, clampStepIndex } from "@/lib/guides/logic";
import { isGuideRouteCompleted, markGuideRouteCompleted, useGuideProgress } from "@/lib/guides/progress";

const EVENT = "mogmine:guide-replay";
const anchors = () => new Set(Array.from(document.querySelectorAll<HTMLElement>("[data-guide]")).map((element) => element.dataset.guide).filter((value): value is string => !!value));

export function GuideOverlay() {
  const pathname = usePathname();
  const prefs = usePrefs();
  const progress = useGuideProgress();
  const routeSteps = useMemo(() => guideForRoute(pathname), [pathname]);
  const [steps, setSteps] = useState<GuideStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOpen(false); setSteps([]); setStepIndex(0);
    if (!shouldAutoShowGuide({ enabled: prefs.guidesEnabled, steps: routeSteps, completed: isGuideRouteCompleted(progress, pathname) })) return;
    let attempt = 0;
    const poll = () => {
      if (cancelled) return;
      const visible = filterStepsByAnchors(routeSteps ?? [], anchors());
      if (visible.length) { setSteps(visible); setOpen(true); return; }
      if (++attempt < 10) window.setTimeout(poll, 250);
    };
    poll();
    return () => { cancelled = true; };
  }, [pathname, prefs.guidesEnabled, progress, routeSteps]);

  useEffect(() => {
    const onReplay = (event: Event) => {
      const route = (event as CustomEvent<{ route?: string }>).detail?.route;
      if (route !== pathname) return;
      const visible = filterStepsByAnchors(guideForRoute(pathname) ?? [], anchors());
      if (visible.length) { setSteps(visible); setStepIndex(0); setOpen(true); }
    };
    window.addEventListener(EVENT, onReplay);
    return () => window.removeEventListener(EVENT, onReplay);
  }, [pathname]);

  const close = () => { setOpen(false); setSteps([]); setStepIndex(0); };
  const finish = () => { markGuideRouteCompleted(pathname); close(); };
  useEffect(() => {
    if (!open || !steps.length) return;
    const current = steps[clampStepIndex(stepIndex, steps.length)];
    const element = current && document.querySelector<HTMLElement>(`[data-guide="${CSS.escape(current.anchor)}"]`);
    if (!element) {
      const visible = filterStepsByAnchors(steps, anchors());
      if (visible.length) { setSteps(visible); setStepIndex((index) => clampStepIndex(index, visible.length)); } else close();
      return;
    }
    element.scrollIntoView({ block: "center", behavior: "smooth" });
    element.classList.add("guide-anchor-highlight");
    return () => element.classList.remove("guide-anchor-highlight");
  }, [open, stepIndex, steps]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") finish(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, pathname]);
  if (!open || !steps.length) return null;
  const currentIndex = clampStepIndex(stepIndex, steps.length);
  const current = steps[currentIndex];
  return <aside className="guide-card" role="dialog" aria-label="Page guide" aria-live="polite">
    <div className="guide-card-kicker">Step {currentIndex + 1} of {steps.length}</div>
    <h2>{current.title}</h2>
    <p>{current.body}</p>
    <div className="guide-card-actions">
      <button type="button" className="btn-ghost" onClick={() => setStepIndex((index) => clampStepIndex(index - 1, steps.length))} disabled={currentIndex === 0}>Back</button>
      <button type="button" className="btn-ghost" onClick={finish}>Skip</button>
      {currentIndex === steps.length - 1 ? <button type="button" className="btn-secondary" onClick={finish}>Done</button> : <button type="button" className="btn-primary" onClick={() => setStepIndex((index) => clampStepIndex(index + 1, steps.length))}>Next</button>}
    </div>
  </aside>;
}
