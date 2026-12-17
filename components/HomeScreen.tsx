"use client";
// Studio Home (docs/45 §1): calm launcher — where was I, what's waiting,
// where do I go next. Next actions and open threads, never a stats wall.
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
    { href: "/practice/review", label: "Practice review", blurb: "Screenshot in, your words first, receipts honest", badge: "new surface" },
    { href: "/review", label: "Review queue", blurb: "Days nobody has reviewed yet", badge: undefined },
    { href: "/scenario", label: "Scenario drill", blurb: "Blind rep, answer before reveal", badge: "local-only" },
  ].slice(0, HOME_CONTINUE_CAP);

  return (
    <div className="studio-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">MogMine home · MogCraft canvas</p>
        <h1>Where were you?</h1>
        <p className="muted">Resume the work, see what agents left for your call, then pick a room. Nothing here is a score.</p>
      </header>

      <Link href="/today" className="studio-cockpit card">
        <span>
          <strong>Today cockpit</strong>
          <small>Plan, guardrails, account cards, day trades — one tap in.</small>
        </span>
        <span aria-hidden="true">→</span>
      </Link>

      <section aria-labelledby="home-continue">
        <h2 id="home-continue" className="studio-h2">Continue</h2>
        <div className="studio-grid">
          {continueThreads.map((t) => (
            <Link key={t.href} href={t.href} className="studio-card card">
              <strong>{t.label}</strong>
              <small>{t.blurb}</small>
              {t.badge && <span className="studio-badge">{t.badge}</span>}
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="home-inbox">
        <div className="studio-row-head">
          <h2 id="home-inbox" className="studio-h2">Agent inbox</h2>
          <Link href="/inbox">All groups →</Link>
        </div>
        <div className="studio-grid">
          {groups.map((g) => (
            <Link key={g.id} href={g.href} className="studio-card card">
              <strong>{g.label}</strong>
              <small>{g.blurb}</small>
              <Count value={g.count} />
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="home-rooms">
        <h2 id="home-rooms" className="studio-h2">Rooms</h2>
        <div className="studio-grid">
          {STUDIO_ROOMS.map((d) => (
            <Link key={d.href} href={d.href} className="studio-card card">
              <strong>{d.label}</strong>
              <small>{d.blurb}</small>
              {d.badge && <span className="studio-badge">{d.badge}</span>}
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="home-library">
        <h2 id="home-library" className="studio-h2">Library</h2>
        <div className="studio-grid">
          {STUDIO_LIBRARY.map((d) => (
            <Link key={d.href} href={d.href} className="studio-card card">
              <strong>{d.label}</strong>
              <small>{d.blurb}</small>
            </Link>
          ))}
        </div>
      </section>

      <footer className="studio-capabilities" aria-label="Honest capability states">
        {CAPABILITY_BADGES.map((c) => (
          <span key={c.label} className="studio-badge">{c.label}: {c.state}</span>
        ))}
      </footer>
    </div>
  );
}
