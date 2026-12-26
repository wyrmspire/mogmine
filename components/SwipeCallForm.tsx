"use client";
// The take half of a call deck: tap the chart for the stop and the target, adjust by a tick, save.
import { useEffect, useRef, useState } from "react";
import { CALL_TICK, callProblem, callReason, isPriceTap, priceAt, shareOf, type Call, type CallPart, type CallScale } from "@/lib/swipe-call";
import { SWIPE_REASON_MAX } from "@/lib/swipe-trainer";

const PARTS: readonly { part: CallPart; label: string; color: string }[] = [
  { part: "stop", label: "Stop", color: "#f0616d" },
  { part: "target", label: "Target", color: "#2ebd85" },
  { part: "entry", label: "Entry", color: "#e8eaed" },
];

export function SwipeCallForm({ scale, src, alt, saving, onSave, onBack }: {
  scale: CallScale;
  src: string;
  alt: string;
  saving: boolean;
  onSave: (reason: string) => void;
  onBack: () => void;
}) {
  const [call, setCall] = useState<Call>({ entry: scale.last, stop: null, target: null });
  const [active, setActive] = useState<CallPart>("stop");
  const [words, setWords] = useState("");
  const problem = callProblem(call);
  const chart = useRef<HTMLDivElement>(null);
  // Once, when the take opens: the whole chart and the Save button fit below its top edge.
  useEffect(() => { chart.current?.scrollIntoView({ block: "start" }); }, []);
  const set = (part: CallPart, price: number) => setCall((now) => ({ ...now, [part]: price }));
  const tapChart = (share: number) => {
    if (!isPriceTap(scale, share)) return;
    set(active, priceAt(scale, share));
    if (active === "stop" && call.target === null) setActive("target");
  };
  const nudge = (ticks: number) => { const price = call[active]; if (price !== null) set(active, price + ticks * CALL_TICK); };

  return (
    <form className="swipe-call" onSubmit={(event) => { event.preventDefault(); if (!problem) onSave(callReason(call, words)); }}>
      <div className="swipe-call-chart" ref={chart}
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); tapChart((event.clientY - box.top) / box.height); }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="studio-shot" src={src} alt={alt} draggable={false} />
        {PARTS.map(({ part, label, color }) => call[part] !== null && (
          <span key={part} className="swipe-call-line" style={{ top: `${shareOf(scale, call[part]!) * 100}%`, borderColor: color }}>
            <b style={{ background: color }}>{label}</b>
          </span>
        ))}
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
        <p className="studio-note" role="status">{problem ?? (call.stop! < call.entry ? "Long. Save when it looks right." : "Short. Save when it looks right.")}</p>
        <button type="submit" className="studio-save-btn" disabled={saving || problem !== null}>{saving ? "Saving…" : "Save: take"}</button>
      </div>
      <input className="swipe-call-words" aria-label="Why (optional)" placeholder="Why (optional)" value={words} maxLength={SWIPE_REASON_MAX - 100} onChange={(event) => setWords(event.target.value)} />
      <button type="button" className="studio-quiet-btn" disabled={saving} onClick={onBack}>Go back</button>
    </form>
  );
}
