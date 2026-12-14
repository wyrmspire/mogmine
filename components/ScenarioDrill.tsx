"use client";
// Quick drill (docs/39 thin slice): one stopped moment, your trade or your pass, then what happened. Next.
import { useEffect, useMemo, useRef, useState } from "react";
import { answerCard, nextCard } from "@/app/scenario/actions";
import { applyDrag, geometryReadout } from "@/lib/chart-svg/drag-handles";
import type { DragHandleKind, TradeGeometry } from "@/lib/chart-svg/drag-handles";
import { DRILL_READS, DRILL_TICK, ORDER_LIFE_MIN, orderKind, parseAnswer, startingGeometry } from "@/lib/scenario/drill";
import type { DrillAnswer, DrillCard, DrillRead } from "@/lib/scenario/drill";
import { cardPicture, revealPicture } from "@/lib/scenario/drill-chart";
import type { DrillPicture } from "@/lib/scenario/drill-chart";
import type { DrillReveal, NextCard } from "@/lib/scenario/drill-server";
import { ScenarioCrosshair, crossAt } from "./ScenarioCrosshair";
import type { Cross } from "./ScenarioCrosshair";
import { ScenarioTradeOverlay } from "./ScenarioTradeOverlay";

type Action = DrillAnswer["action"];
type Geometry = Required<TradeGeometry>;
const ACTIONS: Array<[Action, string]> = [["long", "Long"], ["short", "Short"], ["wait", "Wait"], ["no-trade", "No trade"]];
const HANDLES: Array<[DragHandleKind, string]> = [["entry", "Entry"], ["stop", "Stop"], ["target", "Target"]];
const BIG_H = 230;
const ENTRY_H = 360;
const pts = (n: number) => String(Number(n.toFixed(2)));
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });

/** The chart column's width in whole px; null until measured. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.floor(entry.contentRect.width))));
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

const Picture = ({ svg }: { svg: string }) => <div className="scn-svg" dangerouslySetInnerHTML={{ __html: svg }} />;

export function ScenarioDrill({ first }: { first: NextCard }) {
  const [{ card, progress }, setDeal] = useState(first);
  const [done, setDone] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const advance = async () => {
    setLoading(true);
    setError(null);
    try { setDeal(await nextCard()); window.scrollTo({ top: 0 }); } catch { setError("Couldn't load the next one. Try again."); }
    setLoading(false);
  };
  return (
    <div className="page scn">
      <div className="scn-head"><h1>What would you do here?</h1><span className="muted num">{Math.max(done, progress.answered)} of {progress.total} done</span></div>
      {card
        ? <DrillCardView key={card.id} card={card} onNext={advance} onAnswered={() => setDone(progress.answered + 1)} loading={loading} nextError={error} />
        : <div className="card empty-state"><h3>That&rsquo;s all of them</h3><p>You&rsquo;ve answered every card in the deck.</p></div>}
    </div>
  );
}

function DrillCardView({ card, onNext, onAnswered, loading, nextError }: { card: DrillCard; onNext(): void; onAnswered(): void; loading: boolean; nextError: string | null }) {
  const [ref, width] = useWidth();
  const [action, setAction] = useState<Action | null>(null);
  const entryChart = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [settled, setSettled] = useState<number[]>([]);
  const [selected, setSelected] = useState<DragHandleKind>("entry");
  const [cross, setCross] = useState<Cross | null>(null);
  const [read, setRead] = useState<DrillRead | undefined>();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<DrillReveal | null>(null);
  const pending = useRef<{ id: string; body: string } | null>(null);

  const move = (g: Geometry) => { setGeometry(g); setError(null); };
  const settle = (g: Geometry) => setSettled([g.entry, g.stop, g.target]);
  const pick = (next: Action) => {
    setAction(next);
    setError(null);
    if ((next !== "long" && next !== "short") || geometry?.side === next) return;
    const start = startingGeometry(next, card);
    move(start);
    settle(start);
    // The chart you drag on may be below the fold on a phone.
    entryChart.current?.scrollIntoView({ block: "nearest" });
  };
  const nudge = (ticks: number) => {
    if (!geometry) return;
    const next = applyDrag(geometry, selected, geometry[selected] + ticks * DRILL_TICK, DRILL_TICK).geometry as Geometry;
    move(next);
    settle(next);
  };

  const trading = action === "long" || action === "short";
  const trade = trading ? geometry : null;
  const pictures = useMemo(() => {
    if (width === null) return null;
    const scale = trading ? settled : [];
    return { big: cardPicture(card, "15m", width, BIG_H, scale), entry: cardPicture(card, "5m", width, ENTRY_H, scale) };
  }, [card, width, trading, settled]);
  const after = useMemo(() => (width === null || !reveal ? null : revealPicture(card, reveal.answer, reveal.result, reveal.hidden5, width, 380)), [card, width, reveal]);

  const submit = async () => {
    const draft = parseAnswer(trade ? { action, entry: trade.entry, stop: trade.stop, target: trade.target, note, read } : { action, note, read });
    if (!draft.ok) { setError(draft.error); return; }
    // The same answer keeps its request id, so pressing again after a dropped connection can't save it twice.
    const body = JSON.stringify(draft.value);
    if (pending.current?.body !== body) pending.current = { id: crypto.randomUUID(), body };
    setSaving(true);
    setError(null);
    try {
      const reply = await answerCard(card.id, pending.current.id, draft.value);
      if (reply.ok) { setCross(null); setReveal(reply.value); onAnswered(); window.scrollTo({ top: 0 }); } else setError(reply.error);
    } catch { setError("Couldn't confirm the save. Press it again."); }
    setSaving(false);
  };

  /** Crosshair wiring for one chart. */
  const hover = (key: string, picture: DrillPicture | null | undefined) => ({
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!picture) return;
      const box = e.currentTarget.getBoundingClientRect();
      setCross(crossAt(key, picture, e.clientX - box.left, e.clientY - box.top));
    },
    onPointerLeave: () => setCross(null),
    onPointerCancel: () => setCross(null),
  });
  const crosshair = (key: string, picture: DrillPicture, height: number) => width !== null && <ScenarioCrosshair chart={key} picture={picture} cross={cross} width={width} height={height} />;

  if (reveal) {
    return (
      <div ref={ref}>
        <Result reveal={reveal} />
        <div className="scn-chart" {...hover("after", after)}>{after && width !== null && <><Picture svg={after.svg} />
          {"entry" in reveal.answer && <ScenarioTradeOverlay picture={after} width={width} height={380} span={after.span} geometry={{ ...reveal.answer, side: reveal.answer.action }} />}{crosshair("after", after, 380)}</>}</div>
        {reveal.answer.read && <p className="scn-note muted">Your read: {reveal.answer.read}.</p>}
        {reveal.answer.note && <p className="scn-note muted">You said: &ldquo;{reveal.answer.note}&rdquo;</p>}
        <div className="scn-dock">
          {nextError && <p role="alert" className="negative">{nextError}</p>}
          <button type="button" className="btn-primary btn-block" onClick={onNext} disabled={loading}>{loading ? "Loading…" : "Next one"}</button>
        </div>
      </div>
    );
  }

  const readout = trade && geometryReadout(trade, DRILL_TICK);
  const kind = trade && orderKind(trade, card.lastPrice);
  const overlay = (key: "big" | "entry") => pictures && trade && width !== null && (
    <ScenarioTradeOverlay
      picture={pictures[key]} width={width} height={key === "big" ? BIG_H : ENTRY_H} geometry={trade} readOnly={key === "big"}
      selected={selected} onSelect={setSelected} onChange={move} onSettle={settle}
    />
  );
  return (
    <div ref={ref}>
      <p className="muted scn-when">It&rsquo;s {clock(card.decisionAt)} CT. Price is <b className="num">{card.lastPrice.toFixed(2)}</b>.</p>
      {card.recap.length > 0 && <dl className="scn-recap">{card.recap.map((line) => <div key={line.label}><dt>{line.label}</dt><dd>{line.text}</dd></div>)}</dl>}
      <div className="scn-chart" style={{ minHeight: BIG_H }} {...hover("big", pictures?.big)}>{pictures && <Picture svg={pictures.big.svg} />}{overlay("big")}{pictures && crosshair("big", pictures.big, BIG_H)}</div>
      <div ref={entryChart} className="scn-chart scn-entry" style={{ minHeight: ENTRY_H }} {...hover("entry", pictures?.entry)}>{pictures && <Picture svg={pictures.entry.svg} />}{overlay("entry")}{pictures && crosshair("entry", pictures.entry, ENTRY_H)}</div>
      <p className="muted scn-key">PDH, PDL and PDC are the last session&rsquo;s 8:30 to 3:00 high, low and close. ONH and ONL are overnight. ADR is the 14-day average range around the open.</p>
      <div className="scn-read" role="group" aria-label="Is this move fooling or running?">
        <span>Is this move fooling or running?</span>
        {DRILL_READS.map((key) => <button key={key} type="button" aria-pressed={read === key} onClick={() => setRead(read === key ? undefined : key)}>{key === "fooling" ? "Fooling" : "Running"}</button>)}
      </div>
      <textarea className="scn-text" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why? (optional)" aria-label="Why? Optional note" />

      <div className="scn-dock">
        {error && <p role="alert" className="negative">{error}</p>}
        {readout && (
          <>
            <div className="scn-steps">
              <div className="scn-pick" role="group" aria-label="Price to move">
                {HANDLES.map(([key, label]) => <button key={key} type="button" aria-pressed={selected === key} onClick={() => setSelected(key)}>{label}</button>)}
              </div>
              <button type="button" className="scn-step" onClick={() => nudge(-1)} aria-label={`${selected} down one tick`}>▼</button>
              <button type="button" className="scn-step" onClick={() => nudge(1)} aria-label={`${selected} up one tick`}>▲</button>
            </div>
            <p className="scn-readout num">
              Risk {pts(readout.riskPoints ?? 0)} · Reward {pts(readout.rewardPoints ?? 0)}{readout.rMultiple !== null && ` · ${readout.rMultiple.toFixed(1)}R`}
              <span className="muted"> · {kind === "market" ? "in right now" : `${kind} order`}</span>
            </p>
          </>
        )}
        <div className="scn-actions" role="group" aria-label="Your call">
          {ACTIONS.map(([key, label]) => <button key={key} type="button" className={key} aria-pressed={action === key} onClick={() => pick(key)}>{label}</button>)}
        </div>
        {action && <button type="button" className="btn-primary btn-block" onClick={submit} disabled={saving}>{saving ? "Saving…" : "Lock it in and show me"}</button>}
      </div>
    </div>
  );
}

function Result({ reveal: { answer, result, hour } }: { reveal: DrillReveal }) {
  const { points, r, best, outcome } = result;
  const moved = hour ? `In the next hour it went up as much as ${pts(hour.up)} and down as much as ${pts(hour.down)}.` : "";
  const head = {
    target: "Hit your target", stop: "Stopped out", time: "Still open at 3:00, so out there", "no-fill": "Never filled",
    "cant-tell": "Too close to call", "no-position": answer.action === "wait" ? "You waited" : "You passed",
  }[outcome];
  const detail = {
    target: "", stop: "", time: "",
    "no-fill": `Price didn't reach your entry within ${ORDER_LIFE_MIN} minutes. ${moved}`,
    "cant-tell": "It could have hit either price first inside the same minute, so this one isn't scored.",
    "no-position": moved,
  }[outcome];
  const sign = (n: number) => (n > 0 ? "+" : "");
  return (
    <div className="scn-result" role="status">
      <h2>{head}{points !== null && <span className={`num ${points > 0 ? "positive" : points < 0 ? "negative" : ""}`}> {sign(points)}{pts(points)} pts{r !== null && ` (${sign(r)}${r.toFixed(1)}R)`}</span>}</h2>
      {detail && <p className="muted">{detail}</p>}
      {points !== null && points <= 0 && best !== null && best > 0 && <p className="muted">It went your way by {pts(best)} first.</p>}
    </div>
  );
}
