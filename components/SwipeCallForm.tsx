"use client";
// The take half of a call deck: Long or Short fills in a 10 point stop and a 1.5R target, or tap the chart for them. Adjust by a tick, save.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CALL_EXTRA_MAX, CALL_TICK, callProblem, callReason, callSummary, isPriceTap, lineAt, movePart, priceAt, startCall, type CallDraft, type CallPart, type CallScale } from "@/lib/swipe-call";
import { SWIPE_REASON_MAX } from "@/lib/swipe-trainer";

const PARTS: readonly { part: CallPart; label: string; color: string }[] = [
  { part: "stop", label: "Stop", color: "#f0616d" },
  { part: "target", label: "Target", color: "#2ebd85" },
  { part: "entry", label: "Entry", color: "#e8eaed" },
];

export function SwipeCallForm({ scale, src, alt, zoom, zoomed, saving, onSave, onBack }: {
  /** The scale of the picture in `src`. It changes when he zooms; the prices he set do not. */
  scale: CallScale;
  src: string;
  alt: string;
  /** The zoom button, when the card has a zoomed-out picture. */
  zoom?: ReactNode;
  /** He has looked at the zoomed-out picture on this card. */
  zoomed: boolean;
  saving: boolean;
  onSave: (reason: string) => void;
  onBack: () => void;
}) {
  const [draft, setDraft] = useState<CallDraft>({ call: { entry: scale.last, stop: null, target: null }, own: { stop: false, target: false } });
  const call = draft.call;
  const [active, setActive] = useState<CallPart>("stop");
  const [words, setWords] = useState("");
  const [entryPlaced, setEntryPlaced] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const problem = callProblem(call);
  const chart = useRef<HTMLDivElement>(null);
  // Once, when the take opens: the whole chart and the Save button fit below its top edge.
  useEffect(() => { chart.current?.scrollIntoView({ block: "start" }); }, []);
  const side = call.stop === null || call.stop === call.entry ? null : call.stop < call.entry ? "long" : "short";
  const set = (part: CallPart, price: number) => {
    if (part === "entry") setEntryPlaced(true);
    setDraft((now) => movePart(now, part, price));
  };
  const tapChart = (share: number) => {
    if (!isPriceTap(scale, share)) return;
    set(active, priceAt(scale, share));
    if (active === "stop" && !draft.own.target) setActive("target");
  };
  const nudge = (ticks: number) => { const price = call[active]; if (price !== null) set(active, price + ticks * CALL_TICK); };

  return (
    <form className="swipe-call" onSubmit={(event) => { event.preventDefault(); if (!problem) onSave(callReason(call, words, { own: draft.own, entryPlaced, zoomed, seconds: (Date.now() - openedAt) / 1000 })); }}>
      <div className="swipe-call-chart" ref={chart}
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); tapChart((event.clientY - box.top) / box.height); }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="studio-shot" src={src} alt={alt} draggable={false} />
        {PARTS.map(({ part, label, color }) => {
          const price = call[part];
          if (price === null) return null;
          const { share, off } = lineAt(scale, price);
          return (
            <span key={part} className="swipe-call-line" style={{ top: `${share * 100}%`, borderColor: color, borderTopStyle: off ? "dotted" : "solid" }}>
              <b style={{ background: color }}>{label}{off}</b>
            </span>
          );
        })}
      </div>
      <div className="swipe-call-actions">
        <div className="swipe-call-parts">
          {PARTS.map(({ part, label, color }) => (
            <button key={part} type="button" aria-pressed={active === part} style={active === part ? { borderColor: color } : undefined} onClick={() => setActive(part)}>
              {label}<small>{call[part] === null ? "tap" : call[part]!.toFixed(2)}</small>
            </button>
          ))}
          <button type="button" aria-label="One tick down" disabled={call[active] === null} onClick={() => nudge(-1)}>−</button>
          <button type="button" aria-label="One tick up" disabled={call[active] === null} onClick={() => nudge(1)}>+</button>
        </div>
        <div className="swipe-call-side">
          <p className="studio-note" role="status">{problem ?? callSummary(call)}</p>
          {(["long", "short"] as const).map((way) => (
            <button key={way} type="button" aria-pressed={side === way} onClick={() => { setDraft((now) => startCall(now.call.entry, way)); setActive("stop"); }}>
              {way === "long" ? "Long" : "Short"}
            </button>
          ))}
        </div>
        <div className="swipe-call-save">
          <button type="submit" className="studio-save-btn" disabled={saving || problem !== null}>{saving ? "Saving…" : "Save: take"}</button>
          {zoom}
        </div>
      </div>
      <input className="swipe-call-words" aria-label="Why (optional)" placeholder="Why (optional)" value={words} maxLength={SWIPE_REASON_MAX - CALL_EXTRA_MAX} onChange={(event) => setWords(event.target.value)} />
      <button type="button" className="studio-quiet-btn" disabled={saving} onClick={onBack}>Go back</button>
    </form>
  );
}
