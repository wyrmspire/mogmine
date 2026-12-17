"use client";
// Studio Home (docs/45 §1) in MogCraft language: navy canvas, amber
// eyebrow, huge title, hairline rows/columns — no card grid, little text.
// Calm launcher: where was I, what's waiting, where do I go next.
import Link from "next/link";
import { CAPABILITY_BADGES, HOME_CONTINUE_CAP, STUDIO_LIBRARY, STUDIO_ROOMS, inboxGroups } from "@/lib/studio-shell";
import { useAttentionCounts } from "./useAttentionCounts";

function Count({ value }: { value: number | null }) {
  if (value === null) return <span className="studio-count studio-count-unknown">unknown</span>;
  if (value === 0) return <span className="studio-count">clear</span>;
  return <span className="studio-count studio-count-waiting">{value} waiting</span>;
}

export function HomeScreen() {
  const attention = useAttentionCounts();
  const groups = inboxGroups(attention);
  const continueThreads = [
    { href: "/practice/review", label: "Practice review", blurb: "Screenshot in, your words first", badge: "new" },
    { href: "/review", label: "Review queue", blurb: "Days nobody has reviewed yet", badge: undefined },
    { href: "/scenario", label: "Scenario drill", blurb: "Blind rep, answer before reveal", badge: "local-only" },
  ].slice(0, HOME_CONTINUE_CAP);

  return (
    <div className="studio-page studio-home">
      <header className="studio-masthead">
        <div>
          <p className="studio-eyebrow">MogMine / Studio</p>
          <h1>Where were you?</h1>
        </div>
        <div className="studio-masthead-meta">
          <p className="studio-decision-tag">Home</p>
          <p>Resume · waiting · rooms</p>
        </div>
      </header>

      <Link href="/today" className="studio-cockpit-row">
        <span>
          <strong>Today cockpit</strong>
          <small>Plan, guardrails, day trades</small>
        </span>
        <span aria-hidden="true" className="studio-arrow">→</span>
      </Link>

      <section aria-labelledby="home-continue" className="studio-article">
        <h2 id="home-continue" className="studio-h2">Continue</h2>
        <div className="studio-continue-grid">
          {continueThreads.map((t, i) => (
            <Link key={t.href} href={t.href} className="studio-continue">
              <span className="studio-continue-letter" aria-hidden="true">{"ABC"[i]}</span>
              <strong>{t.label}</strong>
              <small>{t.blurb}</small>
              {t.badge && <span className="studio-badge">{t.badge}</span>}
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="home-inbox" className="studio-article">
        <div className="studio-row-head">
          <h2 id="home-inbox" className="studio-h2">Agent inbox</h2>
          <Link href="/inbox">All groups →</Link>
        </div>
        <div className="studio-inbox-strip">
          {groups.map((g) => (
            <Link key={g.id} href={g.href} className="studio-inbox-cell">
              <strong>{g.label}</strong>
              <Count value={g.count} />
            </Link>
          ))}
        </div>
      </section>

      <div className="studio-rooms-library">
        <section aria-labelledby="home-rooms" className="studio-article">
          <h2 id="home-rooms" className="studio-h2">Rooms</h2>
          <nav aria-label="Rooms">
            {STUDIO_ROOMS.map((d) => (
              <Link key={d.href} href={d.href} className="studio-dest-row">
                <span><strong>{d.label}</strong><small>{d.blurb}</small></span>
                {d.badge && <span className="studio-badge">{d.badge}</span>}
                <span aria-hidden="true" className="studio-arrow">→</span>
              </Link>
            ))}
          </nav>
        </section>
        <section aria-labelledby="home-library" className="studio-article">
          <h2 id="home-library" className="studio-h2">Library</h2>
          <nav aria-label="Library">
            {STUDIO_LIBRARY.map((d) => (
              <Link key={d.href} href={d.href} className="studio-dest-row">
                <span><strong>{d.label}</strong><small>{d.blurb}</small></span>
                <span aria-hidden="true" className="studio-arrow">→</span>
              </Link>
            ))}
          </nav>
        </section>
      </div>

      <footer className="studio-capabilities" aria-label="Honest capability states">
        {CAPABILITY_BADGES.map((c) => (
          <span key={c.label}>{c.label}: {c.state}</span>
        ))}
      </footer>
    </div>
  );
}
