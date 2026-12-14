"use client";
// Quick drill (docs/39 thin slice): one stopped moment, your trade or your pass, then what happened. Next.
// Studio fusion layout: chart card left, execution rail right, one screen on desktop. Engine unchanged.
import { useEffect, useMemo, useRef, useState } from "react";
import { answerCard, correctCard, nextCard } from "@/app/scenario/actions";
import { applyDrag, geometryReadout } from "@/lib/chart-svg/drag-handles";
import type { DragHandleKind, TradeGeometry } from "@/lib/chart-svg/drag-handles";
import { DRILL_READS, DRILL_SYMBOL, DRILL_TICK, ORDER_LIFE_MIN, orderKind, parseAnswer, startingGeometry } from "@/lib/scenario/drill";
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
const CHART_GAP = 8;
const pts = (n: number) => String(Number(n.toFixed(2)));
const price = (n: number) => n.toFixed(2);
const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" });

/** The charts area's size in whole px; null until measured. The area is sized by CSS, never by the charts. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([entry]) => {
      const width = Math.max(260, Math.floor(entry.contentRect.width));
      const height = Math.max(320, Math.floor(entry.contentRect.height));
      setSize((prev) => (prev?.width === width && prev?.height === height ? prev : { width, height }));
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, size] as const;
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
  const [ref, size] = useSize();
  const guide = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [settled, setSettled] = useState<number[]>([]);
  const [selected, setSelected] = useState<DragHandleKind>("entry");
  const [cross, setCross] = useState<Cross | null>(null);
  const [read, setRead] = useState<DrillRead | undefined>();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<DrillReveal | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const pending = useRef<{ id: string; body: string } | null>(null);
  const pendingFix = useRef<{ id: string; body: string } | null>(null);

  const width = size?.width ?? null;
  const bigH = size ? Math.round((size.height - CHART_GAP) * 0.39) : 230;
  const entryH = size ? size.height - CHART_GAP - bigH : 360;
  const revealH = size?.height ?? 380;

  const move = (g: Geometry) => { setGeometry(g); setError(null); };
  const settle = (g: Geometry) => setSettled([g.entry, g.stop, g.target]);
  const pick = (next: Action) => {
    setAction(next);
    setError(null);
    if ((next !== "long" && next !== "short") || geometry?.side === next) return;
    const start = startingGeometry(next, card);
    move(start);
    settle(start);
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
    return { big: cardPicture(card, "15m", width, bigH, scale), entry: cardPicture(card, "5m", width, entryH, scale) };
  }, [card, width, bigH, entryH, trading, settled]);
  const after = useMemo(() => (width === null || !reveal ? null : revealPicture(card, reveal.answer, reveal.result, reveal.hidden5, width, revealH)), [card, width, reveal, revealH]);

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

  /** Start a correction from the answer on record; saving appends it, the original stays. */
  const startCorrecting = () => {
    if (!reveal) return;
    setAction(reveal.answer.action);
    setNote("");
    setRead(reveal.answer.read);
    if ("entry" in reveal.answer) {
      const g = { side: reveal.answer.action, entry: reveal.answer.entry, stop: reveal.answer.stop, target: reveal.answer.target };
      move(g);
      settle(g);
    }
    setError(null);
    setCorrecting(true);
  };
  const submitCorrection = async () => {
    const draft = parseAnswer(trade ? { action, entry: trade.entry, stop: trade.stop, target: trade.target, note, read } : { action, note, read });
    if (!draft.ok) { setError(draft.error); return; }
    const body = JSON.stringify(draft.value);
    if (pendingFix.current?.body !== body) pendingFix.current = { id: crypto.randomUUID(), body };
    setSaving(true);
    setError(null);
    try {
      const reply = await correctCard(card.id, pendingFix.current.id, draft.value);
      if (reply.ok) { setReveal(reply.value); setCorrecting(false); } else setError(reply.error);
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

  // The readout strip follows the crosshair; at rest it shows the last bar you can see.
  const shown = (() => {
    if (reveal) {
      const bar = (cross?.time != null && after?.bars.find((b) => b.time === cross.time)) || card.bars5[card.bars5.length - 1];
      return { tf: "5m", bar };
    }
    if (cross?.time != null && pictures) {
      const key = cross.chart === "big" ? "big" : "entry";
      const bar = pictures[key].bars.find((b) => b.time === cross.time);
      if (bar) return { tf: key === "big" ? "15m" : "5m", bar };
    }
    return { tf: "5m", bar: card.bars5[card.bars5.length - 1] };
  })();

  const readout = trade && geometryReadout(trade, DRILL_TICK);
  const kind = trade && orderKind(trade, card.lastPrice);
  const answerTrade = reveal && "entry" in reveal.answer ? reveal.answer : null;
  const stats: Array<[string, string]> = [
    ["Reference", price(card.lastPrice)],
    ["Stop", trade ? price(trade.stop) : answerTrade ? price(answerTrade.stop) : "—"],
    ["Target", trade ? price(trade.target) : answerTrade ? price(answerTrade.target) : "—"],
    ["Risk", readout?.riskPoints != null ? `${pts(readout.riskPoints)} pts` : answerTrade ? `${pts(Math.abs(answerTrade.entry - answerTrade.stop))} pts` : "—"],
    ["Planned R", readout?.rMultiple != null ? `${readout.rMultiple.toFixed(1)}R`
      : answerTrade ? `${(Math.abs(answerTrade.target - answerTrade.entry) / Math.abs(answerTrade.entry - answerTrade.stop)).toFixed(1)}R` : "—"],
  ];

  const overlay = (key: "big" | "entry") => pictures && trade && width !== null && (
    <ScenarioTradeOverlay
      picture={pictures[key]} width={width} height={key === "big" ? bigH : entryH} geometry={trade} readOnly={key === "big"}
      selected={selected} onSelect={setSelected} onChange={move} onSettle={settle}
    />
  );

  return (
    <div className="scn-grid">
      <section className="scn-chart-card" aria-label={`${DRILL_SYMBOL} chart`}>
        <header className="scn-chart-bar">
          <b>{DRILL_SYMBOL}</b>
          <span className="muted">15m · 5m</span>
          <span className="muted scn-session">RTH · {clock(card.decisionAt)} CT</span>
          <span className="scn-status">{reveal ? "Revealed" : `Stopped · ${price(card.lastPrice)}`}</span>
          <button type="button" className="scn-guide-btn" onClick={() => guide.current?.showModal()}>Guide</button>
        </header>
        <div className="scn-ohlcv num" aria-label="Bar readout">
          <span className="scn-ohlcv-tf">{shown.tf} · {clock(shown.bar.time)}</span>
          <span>O <b>{price(shown.bar.open)}</b></span>
          <span>H <b>{price(shown.bar.high)}</b></span>
          <span>L <b>{price(shown.bar.low)}</b></span>
          <span>C <b className={shown.bar.close >= shown.bar.open ? "positive" : "negative"}>{price(shown.bar.close)}</b></span>
          <span>V <b>{Math.round(shown.bar.volume).toLocaleString("en-US")}</b></span>
        </div>
        <div ref={ref} className="scn-charts">
          {reveal ? (
            <div className="scn-chart" style={{ height: revealH }} {...hover("after", after)}>{after && width !== null && <><Picture svg={after.svg} />
              {"entry" in reveal.answer && <ScenarioTradeOverlay picture={after} width={width} height={revealH} span={after.span} geometry={{ ...reveal.answer, side: reveal.answer.action }} />}{crosshair("after", after, revealH)}</>}</div>
          ) : (
            <>
              <div className="scn-chart" style={{ height: bigH }} {...hover("big", pictures?.big)}>{pictures && <Picture svg={pictures.big.svg} />}{overlay("big")}{pictures && crosshair("big", pictures.big, bigH)}</div>
              <div className="scn-chart scn-entry" style={{ height: entryH }} {...hover("entry", pictures?.entry)}>{pictures && <Picture svg={pictures.entry.svg} />}{overlay("entry")}{pictures && crosshair("entry", pictures.entry, entryH)}</div>
            </>
          )}
        </div>
        <footer className="scn-stats num">
          {stats.map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}
        </footer>
      </section>

      <aside className="scn-rail">
        {reveal ? (
          <>
            <Result reveal={reveal} />
            {reveal.answer.read && <p className="scn-note muted">Your read: {reveal.answer.read}.</p>}
            {reveal.answer.note && <p className="scn-note muted">You said: &ldquo;{reveal.answer.note}&rdquo;</p>}
            {reveal.corrections.map((fix, i) => (
              <p key={i} className="scn-note muted">Correction: {describeAnswer(fix)}{fix.note && <> — &ldquo;{fix.note}&rdquo;</>}</p>
            ))}
            {correcting ? (
              <>
                <div className="scn-actions" role="group" aria-label="Your corrected call">
                  {ACTIONS.map(([key, label]) => <button key={key} type="button" className={key} aria-pressed={action === key} onClick={() => pick(key)}>{label}</button>)}
                </div>
                {trade && readout && (
                  <div className="scn-nudge">
                    <div className="scn-steps">
                      <div className="scn-pick" role="group" aria-label="Price to move">
                        {HANDLES.map(([key, label]) => <button key={key} type="button" aria-pressed={selected === key} onClick={() => setSelected(key)}>{label}</button>)}
                      </div>
                      <button type="button" className="scn-step" onClick={() => nudge(-1)} aria-label={`${selected} down one tick`}>▼</button>
                      <button type="button" className="scn-step" onClick={() => nudge(1)} aria-label={`${selected} up one tick`}>▲</button>
                    </div>
                    <p className="scn-readout num">Risk {pts(readout.riskPoints ?? 0)} · Reward {pts(readout.rewardPoints ?? 0)}</p>
                  </div>
                )}
                <textarea className="scn-text" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed your mind? (optional)" aria-label="What changed your mind? Optional note" />
                {error && <p role="alert" className="negative">{error}</p>}
                <button type="button" className="scn-lock" onClick={submitCorrection} disabled={!action || saving}>{saving ? "Saving…" : "Save correction"}</button>
                <button type="button" className="scn-guide-btn" onClick={() => setCorrecting(false)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="scn-guide-btn" onClick={startCorrecting}>Correct it</button>
            )}
            <div className="scn-rail-foot">
              {nextError && <p role="alert" className="negative">{nextError}</p>}
              <button type="button" className="scn-lock" onClick={onNext} disabled={loading}>{loading ? "Loading…" : "Next one"}</button>
            </div>
          </>
        ) : (
          <>
            {card.recap.length > 0 && (
              <dl className="scn-recap">{card.recap.map((line) => (
                <div key={line.label}><dt>{line.label}</dt><dd>{line.text}</dd></div>
              ))}</dl>
            )}
            <div className="scn-actions" role="group" aria-label="Your call">
              {ACTIONS.map(([key, label]) => <button key={key} type="button" className={key} aria-pressed={action === key} onClick={() => pick(key)}>{label}</button>)}
            </div>
            {trade && readout && (
              <div className="scn-nudge">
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
              </div>
            )}
            <div className="scn-read" role="group" aria-label="Is this move fooling or running?">
              <span>Is this move fooling or running?</span>
              {DRILL_READS.map((key) => <button key={key} type="button" aria-pressed={read === key} onClick={() => setRead(read === key ? undefined : key)}>{key === "fooling" ? "Fooling" : "Running"}</button>)}
            </div>
            <textarea className="scn-text" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why? (optional)" aria-label="Why? Optional note" />
            <div className="scn-rail-foot">
              {error && <p role="alert" className="negative">{error}</p>}
              <button type="button" className="scn-lock" onClick={submit} disabled={!action || saving}>{saving ? "Saving…" : "Lock it in and show me"}</button>
            </div>
          </>
        )}
      </aside>

      <dialog ref={guide} className="scn-guide" aria-labelledby="scn-guide-title" onClick={(e) => { if (e.target === guide.current) guide.current.close(); }}>
        <h2 id="scn-guide-title">Level key</h2>
        <dl>
          <div><dt>PDH / PDL / PDC</dt><dd>Last session&rsquo;s 8:30 to 3:00 high, low and close.</dd></div>
          <div><dt>ONH / ONL</dt><dd>Overnight high and low, into the 8:30 open.</dd></div>
          <div><dt>ADR High / Low</dt><dd>The 14-day average range, split either side of the open.</dd></div>
          <div><dt>VWAP · 200 EMA</dt><dd>Session VWAP with its bands, and the 200-bar average on each timeframe.</dd></div>
        </dl>
        <p className="muted">Lines start when the level was known. Nothing on the chart ends after the stopped moment.</p>
        <button type="button" className="scn-lock" onClick={() => guide.current?.close()}>Close</button>
      </dialog>
    </div>
  );
}

const describeAnswer = (a: DrillAnswer) =>
  "entry" in a ? `${a.action} ${price(a.entry)}, stop ${price(a.stop)}, target ${price(a.target)}`
    : a.action === "wait" ? "wait" : "no trade";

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
