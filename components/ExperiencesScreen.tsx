"use client";
// Experiences destination (docs/45 §3): judge, practice, be taught —
// compositions of MogCraft vocabulary inside one shell contract:
// answer before reveal, wait is first-class, honest capability badges.
import Link from "next/link";

const EXPERIENCES = [
  { href: "/experiences/teach", label: "Teaching lesson", blurb: "Sweep and reclaim on the MogCraft canvas, answer before reveal", badge: "synthetic specimen" },
  { href: "/experiences/swipe", label: "Swipe", blurb: "One chart at a time. Right for yes, left for no", badge: undefined },
  { href: "/experiences/swipe-lab", label: "Swipe Lab", blurb: "What your swipes are for, what they taught us, and what to ask next", badge: undefined },
  { href: "/experiences/place", label: "Place the trade", blurb: "Set your entry, stop and target on a past chart", badge: undefined },
  { href: "/experiences/manage", label: "Run the trade", blurb: "Take a trade on a past chart, then manage it candle by candle", badge: undefined },
  { href: "/practice/review", label: "Practice review", blurb: "Screenshot front door, your uncued words first, receipts separate", badge: "new surface" },
  { href: "/scenario", label: "Scenario drill", blurb: "Blind rep on the workstation desk, sealed reveal", badge: "local-only" },
  { href: "/drills", label: "Drills", blurb: "Short reps for one skill at a time", badge: undefined },
  { href: "/challenges", label: "Challenges", blurb: "Longer arcs with guardrails", badge: undefined },
  { href: "/practice", label: "Practice passes", blurb: "Historical passes, recovered by pass not by memory", badge: "recovery proven" },
] as const;

export function ExperiencesScreen() {
  return (
    <div className="studio-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">Experiences · MogCraft canvas</p>
        <h1>Judge, practice, be taught</h1>
        <p className="muted">
          Every experience shares one contract: your answer and exact words are
          captured before any reveal, waiting is a first-class answer, and the
          badge on each card says what it really is.
        </p>
      </header>
      <div className="studio-grid">
        {EXPERIENCES.map((e) => (
          <Link key={e.href} href={e.href} className="studio-card card">
            <strong>{e.label}</strong>
            <small>{e.blurb}</small>
            {e.badge && <span className="studio-badge">{e.badge}</span>}
          </Link>
        ))}
      </div>
    </div>
  );
}
