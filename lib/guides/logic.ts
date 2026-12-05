import type { GuideStep } from "./registry.ts";

export function shouldAutoShowGuide(input: { enabled: boolean; steps: GuideStep[] | undefined; completed: boolean }): boolean {
  return input.enabled && !!input.steps?.length && !input.completed;
}

export function filterStepsByAnchors(steps: GuideStep[], present: ReadonlySet<string>): GuideStep[] {
  return steps.filter((step) => present.has(step.anchor));
}

export function clampStepIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Number.isFinite(index) ? Math.trunc(index) : 0));
}
