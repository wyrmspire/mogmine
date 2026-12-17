"use client";
// Studio Home (docs/45 §1): MogCraft canvas-first launcher — where was I,
// what's waiting, where do I go next. Little text, hairline workspace, no card wall.
import Link from "next/link";
import { useMemo } from "react";
import { CAPABILITY_BADGES, HOME_CONTINUE_CAP, STUDIO_LIBRARY, STUDIO_ROOMS, inboxGroups } from "@/lib/studio-shell";
import { STUDIO_SPECIMEN_META, renderStudioSpecimenSvg } from "@/lib/studio-specimen";
import { useAttentionCounts } from "./useAttentionCounts";

function Count({ value }: { value: number | null }) {
  if (value === null) return <span className="studio-count studio-count-unknown">unknown</span>;
  if (value === 0) return <span className="studio-count">clear</span>;
  return <span className="studio-count studio-count-waiting">{value} waiting</span>;
}

export function HomeScreen() {
  const attention = useAttentionCounts();
  const groups = inboxGroups(attention);
  const specimenSvg = useMemo(() => renderStudioSpecimenSvg(960, 360), []);

  const continueThreads = [
    { href: "/practice/review", label: "Practice review", blurb: "Screenshot in, your words first", badge: "local draft" },
    { href: "/review", label: "Review queue", blurb: "Unreviewed sessions", badge: undefined },
    { href: "/scenario", label: "Scenario drill", blurb: "Blind rep before reveal", badge: "local-only" },
  ].slice(0, HOME_CONTINUE_CAP);

  return (
    <div className="studio-page">
      <header className="studio-header">
        <div>
          <p className="studio-eyebrow">MOGMINE / STUDIO · HOME</p>
          <h1 className="studio-title">Where were you?</h1>
          <p className="studio-subtitle">Resume open work or enter a room. Nothing here is a score.</p>
        </div>
        <div className="studio-header-right">
          <Link href="/today" className="studio-cta">Open Today →</Link>
        </div>
      </header>

      <Link href="/practice/review" className="studio-canvas-stage" aria-label="Open practice review studio">
        <div className="studio-canvas-bar">
          <span>
            <strong>{STUDIO_SPECIMEN_META.symbol} · {STUDIO_SPECIMEN_META.timeframe}</strong>
            {" · "}{STUDIO_SPECIMEN_META.title}
          </span>
          <span className="studio-pill studio-pill-amber">DECISION / HIDDEN</span>
        </div>
        <div className="studio-canvas-svg" dangerouslySetInnerHTML={{ __html: specimenSvg }} />
        <div className="studio-canvas-bar">
          <span>Synthetic specimen · {STUDIO_SPECIMEN_META.sessionLabel}</span>
          <span>Open practice review →</span>
        </div>
      </Link>

      <div className="studio-columns">
        <section className="studio-section" aria-labelledby="home-continue">
          <h2 id="home-continue" className="studio-h2">Continue</h2>
          <div className="studio-list">
            {continueThreads.map((t) => (
              <Link key={t.href} href={t.href} className="studio-list-row">
                <span>
                  <strong>{t.label}</strong>
                  <small>{t.blurb}</small>
                </span>
                {t.badge && <span className="studio-badge">{t.badge}</span>}
              </Link>
            ))}
          </div>
        </section>

        <section className="studio-section" aria-labelledby="home-inbox">
          <div className="studio-row-head">
            <h2 id="home-inbox" className="studio-h2">Agent inbox</h2>
            <Link href="/inbox">All groups →</Link>
          </div>
          <div className="studio-list">
            {groups.map((g) => (
              <Link key={g.id} href={g.href} className="studio-list-row">
                <span>
                  <strong>{g.label}</strong>
                  <small>{g.blurb}</small>
                </span>
                <Count value={g.count} />
              </Link>
            ))}
          </div>
        </section>
      </div>

      <section className="studio-section" aria-labelledby="home-rooms">
        <h2 id="home-rooms" className="studio-h2">Rooms</h2>
        <div className="studio-index-grid">
          {STUDIO_ROOMS.map((d) => (
            <Link key={d.href} href={d.href} className="studio-list-row">
              <span>
                <strong>{d.label}</strong>
                <small>{d.blurb}</small>
              </span>
              {d.badge && <span className="studio-badge">{d.badge}</span>}
            </Link>
          ))}
        </div>
      </section>

      <section className="studio-section" aria-labelledby="home-library">
        <h2 id="home-library" className="studio-h2">Library</h2>
        <div className="studio-index-grid">
          {STUDIO_LIBRARY.map((d) => (
            <Link key={d.href} href={d.href} className="studio-list-row">
              <span>
                <strong>{d.label}</strong>
                <small>{d.blurb}</small>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <footer className="studio-capabilities" aria-label="Honest capability states">
        {CAPABILITY_BADGES.map((c) => (
          <span key={c.label} className="studio-pill">{c.label}: {c.state}</span>
        ))}
      </footer>
    </div>
  );
}
