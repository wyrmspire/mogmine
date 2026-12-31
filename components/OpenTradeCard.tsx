"use client";

// Nerdout 21: what Mog can honestly say while a trade is open. Three boxes kept apart; the wording
// and the "Reason unrecorded" rule live in lib/open-trade-card.ts.
import type { CardLine, OpenTradeCardView } from "@/lib/open-trade-card";

function Box({ title, note, lines, empty }: { title: string; note: string | null; lines: readonly CardLine[]; empty: string }) {
  return (
    <section className="open-trade-box">
      <h3>{title}</h3>
      {note && <p className="open-trade-note">{note}</p>}
      {lines.length ? (
        <dl>{lines.map((line) => <div key={`${line.label}|${line.text}`}><dt>{line.label}</dt><dd>{line.text}</dd></div>)}</dl>
      ) : <p className="open-trade-empty">{empty}</p>}
    </section>
  );
}

export function OpenTradeCard({ view, levelsStatus }: { view: OpenTradeCardView; levelsStatus: "off" | "loading" | "none" | "ready" }) {
  const noMachine = levelsStatus === "loading" ? "Loading levels…" : levelsStatus === "off" ? "Levels are turned off on the chart." : "No levels to show.";
  return (
    <section className="open-trade-card specular-card" aria-label="Why am I in this trade?">
      <h2>Why am I in this?</h2>
      {view.reasonUnrecorded && <p className="open-trade-unrecorded"><b>Reason unrecorded.</b></p>}
      <div className="open-trade-now">
        <h3>What matters now</h3>
        <p>{view.invalidation ?? "You did not write what would prove this wrong."}</p>
        {view.invalidation && <p className="open-trade-note">Your invalidation, written before entry</p>}
      </div>
      <Box title="Written before entry" note={view.planName ? `From your plan: ${view.planName}` : null} lines={view.before} empty={view.beforeEmpty} />
      <Box title="Written, time unknown" note={view.timeUnknown.length ? "Could be from before or after entry" : null} lines={view.timeUnknown} empty="Nothing is written on the trade." />
      <Box title="What the chart showed at entry" note="Nearest levels. The machine's read, not your reason" lines={view.machine} empty={noMachine} />
    </section>
  );
}
