/**
 * MogMine Showmob Teaching Contract v1 — Room Block Gallery.
 * Private-only specimen covering every block type in TEACHING_BLOCK_TYPES.
 */

import type { TeachingArtifact } from "./schema.ts";

export const ROOM_BLOCK_GALLERY: TeachingArtifact = {
  id: "mogmine-room-block-gallery-v1",
  schemaVersion: 1,
  visibility: "private",
  title: "MogMine Room Block Gallery: Decision-Time & Review Primitives",
  summary:
    "Private reference artifact exercising all 14 Teaching Contract v1 block types against obsidian/gold semantic tokens.",
  grade: "VERIFIED-CODE",
  receiptRef: "receipt:mogmine/docs-41/gallery-v1",
  knownAt: "2026-12-13T19:00:00Z",
  blocks: [
    {
      id: "hero-intro",
      type: "hero",
      tone: "gold",
      title: "Showmob Teaching Contract v1",
      subtitle: "Private-only room blocks for decision-time review and active recall.",
      badge: "VERIFIED-CODE",
      density: "full",
    },
    {
      id: "text-context",
      type: "text",
      tone: "neutral",
      heading: "Why Decision-Time Framing Matters",
      body: "In MogMine post-mortems, hindsight bias creeps in when outcome charts appear before the operator commits to a diagnosis.",
    },
    {
      id: "callout-privacy",
      type: "note-callout",
      tone: "note",
      title: "Private Room Boundary",
      body: "All Teaching Contract v1 artifacts are strictly private; public visibility is rejected fail-closed at validation.",
    },
    {
      id: "stats-baseline",
      type: "stat-strip",
      tone: "gold",
      items: [
        { label: "Block Types", value: "14", tone: "positive", hint: "Full contract coverage" },
        { label: "Contrast Floor", value: "4.5:1", tone: "note", hint: "WCAG AA on #0b0e14" },
        { label: "Visibility", value: "private", tone: "warning", hint: "Public rejected" },
      ],
    },
    {
      id: "table-gates",
      type: "compact-table",
      tone: "neutral",
      caption: "Validation Gates by Artifact Grade",
      columns: ["Grade", "Receipt Required", "Fail-Closed"],
      rows: [
        ["HOLDS", "Yes", "Yes"],
        ["VERIFIED-CODE", "Recommended", "Yes"],
        ["FAILED", "No", "Yes"],
      ],
    },
    {
      id: "compare-framing",
      type: "comparison",
      tone: "neutral",
      title: "Decision-Time vs Retrospective Framing",
      left: {
        label: "Decision-Time",
        tone: "positive",
        points: [
          "Outcome hidden until commit",
          "Timestamped knownAt boundary",
        ],
      },
      right: {
        label: "Retrospective",
        tone: "warning",
        points: [
          "Outcome visible upfront",
          "Used only after diagnosis",
        ],
      },
    },
    {
      id: "steps-review",
      type: "steps",
      tone: "note",
      title: "Showmob Review Loop",
      items: [
        { title: "Inspect", detail: "Read the decision-time easel figure without outcome leakage.", tone: "note" },
        { title: "Commit", detail: "Record your hypothesis in the fill-in prompt.", tone: "gold" },
        { title: "Reveal", detail: "Unlock the retrospective outcome and compare.", tone: "positive" },
      ],
    },
    {
      id: "figure-easel",
      type: "annotated-figure",
      tone: "warning",
      figureRef: "easel://mogmine/session-41/pre-cutoff",
      caption: "Queue depth and latency at t = 14:02Z prior to circuit-breaker trip.",
      pictureClass: "decision_time",
      knownAt: "2026-12-13T14:02:00Z",
      outcomeHidden: true,
      truthClass: "observed-telemetry",
      callouts: [
        { id: "c1", label: "P99 spike", detail: "Crossed 1.8s threshold", x: 0.42, y: 0.28, tone: "risk" },
        { id: "c2", label: "Retry surge", detail: "3x baseline", x: 0.71, y: 0.55, tone: "warning" },
      ],
    },
    {
      id: "exercise-diagnosis",
      type: "exercise",
      tone: "gold",
      prompt: "Which signal most directly indicates retry amplification?",
      options: [
        { id: "opt-a", label: "Downstream queue depth rising faster than ingress", explanation: "Amplified retries multiply in-flight work." },
        { id: "opt-b", label: "Static CPU utilization on idle workers", explanation: "Idle workers do not drive retry amplification." },
      ],
      correctOptionId: "opt-a",
      workedAnswer: "When queue depth outpaces ingress, client or sidecar retries are multiplying load.",
      workedAnswerHiddenByDefault: true,
    },
    {
      id: "fillin-hypothesis",
      type: "fill-in",
      tone: "note",
      prompt: "State your primary hypothesis before revealing the post-incident trace.",
      placeholder: "e.g., Retry storm triggered by...",
      minLength: 10,
    },
    {
      id: "reveal-outcome",
      type: "reveal",
      tone: "positive",
      label: "Reveal Post-Incident Trace",
      body: "Circuit breaker tripped at 14:03:12Z after retry budget exhaustion; shedding 20% load restored P99 within 45s.",
      requiresCommitFrom: "fillin-hypothesis",
    },
    {
      id: "choice-mitigation",
      type: "choice",
      tone: "gold",
      prompt: "Select the next mitigation to stage in the runbook:",
      options: [
        { id: "ch-1", label: "Cap per-request retry budget at 1", detail: "Prevents multiplicative queue growth." },
        { id: "ch-2", label: "Increase worker timeout to 30s", detail: "Risks holding connections longer." },
      ],
      recommendedId: "ch-1",
    },
    {
      id: "checklist-handoff",
      type: "checklist",
      tone: "positive",
      title: "Pre-Closeout Verification",
      items: [
        { id: "chk-1", label: "Confirm receiptRef attached for HOLDS grade", required: true },
        { id: "chk-2", label: "Verify all semantic tones pass WCAG AA", required: true },
      ],
    },
    {
      id: "slideshow-timeline",
      type: "slideshow",
      tone: "neutral",
      title: "Incident Timeline Frames",
      slides: [
        { id: "s1", title: "14:00Z Baseline", body: "Nominal ingress and P99 at 180ms.", tone: "positive" },
        { id: "s2", title: "14:02Z Inflection", body: "Queue depth diverges from ingress.", tone: "warning" },
        { id: "s3", title: "14:04Z Recovery", body: "Load shed stabilizes downstream latency.", tone: "note" },
      ],
    },
  ],
};
