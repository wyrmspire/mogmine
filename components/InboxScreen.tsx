"use client";
// Agent inbox (docs/45 §4): grouped by ask, not by agent. Read-only groups
// over the existing attention model; answer-back arrives with the docs/43
// persistence owner call. Dismissing is a complete answer, never debt.
import Link from "next/link";
import { inboxGroups } from "@/lib/studio-shell";
import { useAttentionCounts } from "./useAttentionCounts";

export function InboxScreen() {
  const groups = inboxGroups(useAttentionCounts());
  return (
    <div className="studio-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">Agent inbox · read-only groups</p>
        <h1>What’s being asked of you</h1>
        <p className="muted">
          Finished agent work arrives here for your judgment, grouped by the ask.
          No due dates, no nagging counts — a bubble clears by doing the work,
          and dismissing is itself signal.
        </p>
      </header>
      <div className="studio-stack">
        {groups.map((g) => (
          <Link key={g.id} href={g.href} className="studio-card card studio-inbox-row">
            <span>
              <strong>{g.label}</strong>
              <small>{g.blurb}</small>
            </span>
            <span className={g.count ? "studio-count studio-count-waiting" : "studio-count"}>
              {g.count === null ? "unknown" : g.count === 0 ? "clear" : `${g.count} waiting`}
            </span>
          </Link>
        ))}
      </div>
      <p className="muted studio-note">
        Honest seam: answer-back through the inbox contract waits on the
        scenario persistence migration (docs/43), which is prepared, not applied.
        Until then each group opens the surface where the work already lives.
      </p>
    </div>
  );
}
