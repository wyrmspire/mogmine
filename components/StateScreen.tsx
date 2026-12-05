"use client";
import { useMemo } from "react";
import { pnlCents } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { useDailyReviewsStore } from "@/lib/daily-review-store";
import { usePlansStore } from "@/lib/plans-store";
import { usePracticeSessionsStore } from "@/lib/practice-sessions-store";
import { usePrefs } from "@/lib/prefs";
import { buildMogMineStateSnapshot, type StateSection } from "@/lib/state-snapshot";
import { useMemoriesStore } from "@/lib/memories-store";
import { useJournal } from "@/lib/store";
import { useResearchProjects } from "@/lib/strategy-lab/projects-store";
import { DEFAULT_OWNER_USER_ID } from "@/lib/trades";
import { useAuth } from "./useAuth";
import { GuideReplayButton } from "./GuideReplayButton";

const panel: React.CSSProperties = { padding: 14, border: "1px solid var(--border)", borderRadius: 12, background: "var(--surface)", display: "grid", gap: 8 };
const grid: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" };
const number = (value: number | null) => value == null ? "Unavailable" : value.toLocaleString();
const money = (cents: number | null) => cents == null ? "Unavailable" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

function Unavailable({ section }: { section: StateSection<unknown> }) {
  return section.availability === "unavailable" ? <p className="muted" role="status">Unavailable — {section.reason}</p> : null;
}

function Visibility({ section }: { section: StateSection<unknown> }) {
  return <small className="muted">Visible from {section.visibility === "server+device" ? "server and this device" : section.visibility}</small>;
}

/** The two State clocks (docs/35 §3), as the panel labels name them. */
const clockLabel = (clock: "session" | "activity"): string => (clock === "session" ? "session" : "activity day");

export function StateScreen() {
  const auth = useAuth();
  const ownerId = auth.userId ?? DEFAULT_OWNER_USER_ID;
  const accounts = useAccounts();
  const journal = useJournal();
  const plans = usePlansStore();
  const reviews = useDailyReviewsStore();
  const memories = useMemoriesStore();
  const practice = usePracticeSessionsStore();
  const prefs = usePrefs();
  // Device records keep their portable local owner; sync rewrites that owner at the server boundary.
  const projectsResult = useResearchProjects(DEFAULT_OWNER_USER_ID);
  const projects = projectsResult?.ok ? projectsResult.value.projects : undefined;
  const snapshot = useMemo(() => buildMogMineStateSnapshot({
    owner_user_id: ownerId,
    email: auth.email,
    accounts: accounts.hydrated ? accounts.accounts : undefined,
    trades: journal.hydrated ? journal.trades.map((trade) => ({ ...trade, pnl_cents: pnlCents(trade) })) : undefined,
    plans: plans.hydrated ? plans.plans : undefined,
    reviews: reviews.hydrated ? reviews.reviews : undefined,
    practice_sessions: practice.hydrated ? practice.sessions : undefined,
    memories: memories.hydrated ? memories.items : undefined,
    lab_projects: projects,
    prefs,
  }), [accounts, auth.email, journal, memories, ownerId, plans, practice, prefs, projects, reviews]);
  const { today, settings, data_health: health, loose_ends: loose } = snapshot;

  return (
    <section className="page" aria-labelledby="state-title" style={{ display: "grid", gap: 18, maxWidth: 960 }}>
      <header data-guide="state-head">
        <GuideReplayButton route="/state" />
        <h1 id="state-title" style={{ marginBottom: 4 }}>State</h1>
        <p className="muted" style={{ margin: 0 }}>{today.ct_session_date} CT session · rolls at {today.rollover} · Activity day {today.activity_date} (Chicago calendar)</p>
        <small className="muted">{snapshot.identity.email ?? "This device journal"} · {snapshot.identity.fingerprint}</small>
      </header>

      <section data-guide="state-today" aria-labelledby="state-today"><h2 id="state-today">Today</h2><div style={grid}>
        <article style={panel}><h3>Trading <small className="muted">{clockLabel(today.clocks.trading)}</small></h3><Unavailable section={today.trading} />{today.trading.value && <><b>{number(today.trading.value.trades)} trades · {number(today.trading.value.open_trades)} open</b><span>{money(today.trading.value.pnl_cents)} closed P&amp;L</span></>}<Visibility section={today.trading} /></article>
        <article style={panel}><h3>Plans <small className="muted">{clockLabel(today.clocks.plans)}</small></h3><Unavailable section={today.plans} />{today.plans.value && <span>{number(today.plans.value.trading)} Trading · {number(today.plans.value.practice)} Practice</span>}<Visibility section={today.plans} /></article>
        <article style={panel}><h3>Practice <small className="muted">{clockLabel(today.clocks.practice)}</small></h3><Unavailable section={today.practice} />{today.practice.value && <span>{number(today.practice.value.passes_touched)} passes touched · {number(today.practice.value.linked_trades)} linked trades</span>}<Visibility section={today.practice} /></article>
        <article style={panel}><h3>Strategy Lab <small className="muted">{clockLabel(today.clocks.lab)}</small></h3><Unavailable section={today.lab} />{today.lab.value && <><span>{number(today.lab.value.projects_touched)} projects touched</span><span className="muted">Runs unavailable — {today.lab.unavailable_fields?.runs}</span></>}<Visibility section={today.lab} /></article>
        <article style={panel}><h3>Reviews <small className="muted">{clockLabel(today.clocks.reviews)}</small></h3><Unavailable section={today.reviews} />{today.reviews.value && <span>{number(today.reviews.value.trading)} Trading · {number(today.reviews.value.practice)} Practice · {number(today.reviews.value.completed)} done</span>}<Visibility section={today.reviews} /></article>
      </div></section>

      <section data-guide="state-settings" aria-labelledby="state-settings"><h2 id="state-settings">Settings</h2><div style={grid}>
        <article style={panel}><h3>Fixed R</h3><b className="num">{money(settings.effective_fixed_r_cents)}</b><span className="muted">{settings.r_source === "account" ? "Selected Trading account" : settings.r_source === "preference" ? "Default risk preference" : "No saved source"}</span></article>
        <article style={panel}><h3>Chart and session</h3><Unavailable section={settings.chart} />{settings.chart.value && <span>VWAP {settings.chart.value.vwap_anchor} · bands {settings.chart.value.vwap_bands} · 200 EMA {settings.chart.value.ema_200 ? "on" : "off"} · labels {settings.chart.value.level_labels} · {settings.chart.value.time_zone}</span>}<Visibility section={settings.chart} /></article>
      </div></section>

      <section data-guide="state-health" aria-labelledby="state-health"><h2 id="state-health">Data health</h2><div style={grid}>
        {(["archive", "levels", "sync"] as const).map((key) => { const section = health[key]; return <article style={panel} key={key}><h3>{key[0].toUpperCase() + key.slice(1)}</h3><Unavailable section={section} />{key === "archive" && health.archive.value && <span>{health.archive.value.state} · {number(health.archive.value.covered_sessions)} covered sessions</span>}<Visibility section={section} /></article>; })}
      </div></section>

      <section data-guide="state-loose" aria-labelledby="state-loose"><h2 id="state-loose">Loose ends</h2><div style={panel} role="group" aria-labelledby="state-loose">
        <span>{number(loose.unreviewed_trades)} unreviewed trades · {number(loose.untagged_trades)} untagged trades</span>
        <span>{number(loose.open_practice_passes)} open Practice passes · {number(loose.unfinished_reviews)} unfinished reviews</span>
        <span>{number(loose.plans_without_trades)} plans without trades · {number(loose.unresolved_links)} unresolved links</span>
        <span className="muted">These read each record’s own flags — not marked reviewed, no tags. The nav bubbles count what is waiting instead: past sessions no daily review covers, trades with no playbook. Different measures, so the numbers differ.</span>
      </div></section>
    </section>
  );
}
