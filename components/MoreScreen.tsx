"use client";
// Mobile More (docs/45 §9): the rooms/library list behind the five-slot dock.
import Link from "next/link";
import { STUDIO_LIBRARY, STUDIO_ROOMS } from "@/lib/studio-shell";

export function MoreScreen() {
  return (
    <div className="studio-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">MogMine</p>
        <h1>Rooms and library</h1>
      </header>
      <h2 className="studio-h2">Rooms</h2>
      <div className="studio-stack">
        {STUDIO_ROOMS.map((d) => (
          <Link key={d.href} href={d.href} className="studio-card card">
            <strong>{d.label}</strong>
            <small>{d.blurb}</small>
            {d.badge && <span className="studio-badge">{d.badge}</span>}
          </Link>
        ))}
      </div>
      <h2 className="studio-h2">Library</h2>
      <div className="studio-stack">
        {STUDIO_LIBRARY.map((d) => (
          <Link key={d.href} href={d.href} className="studio-card card">
            <strong>{d.label}</strong>
            <small>{d.blurb}</small>
          </Link>
        ))}
      </div>
      <h2 className="studio-h2">System</h2>
      <div className="studio-stack">
        <Link href="/state" className="studio-card card"><strong>State</strong><small>Everything in one place, dials included</small></Link>
        <Link href="/settings" className="studio-card card"><strong>Settings</strong><small>Accounts, agents, preferences</small></Link>
        <Link href="/tune" className="studio-card card"><strong>Tune</strong><small>Visual and risk dials</small></Link>
      </div>
    </div>
  );
}
