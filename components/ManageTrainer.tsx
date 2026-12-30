"use client";
// Run the trade: he takes a trade on a past chart, then the day plays on one candle at a time while he manages it.
// The rules live in lib/manage-trade.ts and the chart in lib/manage-card.ts. The answer is saved before anything after his
// exit is shown. A trade in progress is kept on this device, so a reload carries on from the same candle.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { loadManageCard, managePicture, type ManageCard } from "@/lib/manage-card";
import {
  CANDLE_MINUTES, MANAGE_WORDS_MAX, MAX_MOVES, RULE_WORDS, advance, fiveMinute, manageReason, moveProblem, parseManageReason, priceShown, readInProgress,
  readPlan, riskOf, runRules, runTrade, sessionSummary, withMove, type InProgress, type ManageAnswer, type Move, type RuleName, type TradeState,
} from "@/lib/manage-trade";
import { CALL_TICK, PASS_REASONS, callProblem, callSummary, isPriceTap, lineAt, movePart, priceAt, startCall, type CallDraft, type CallPart } from "@/lib/swipe-call";
import { SWIPE_SETTLE_MS, nextSwipeCard, type SwipeTrainerCard, type SwipeTrainerDeck, type SwipeVerdict } from "@/lib/swipe-trainer";
import { openBrowserSwipeSource, type SwipeAnswerStore, type SwipeSource } from "@/lib/swipe-trainer-durable";
import { useSwipeTrainer, type SwipeSaveResult } from "@/lib/swipe-trainer-store";

const COLOR = { stop: "#f0616d", target: "#2ebd85", entry: "#e8eaed" } as const;
const PARTS: readonly { part: CallPart; label: string }[] = [{ part: "stop", label: "Stop" }, { part: "target", label: "Target" }, { part: "entry", label: "Entry" }];
const PHONE = { width: 380, height: 470, bars: 60 }, DESK = { width: 860, height: 470, bars: 110 };
/** How many finished trades make one sitting, before his results are set beside the fixed rules. */
const SITTING = 5;

const inR = (r: number) => `${r > 0 ? "+" : ""}${(Math.round(r * 100) / 100 || 0).toFixed(2)}R`;
const keyFor = (deck: SwipeTrainerDeck, cardId: string) => `mogmine.manage.${deck.deck_version.slice(0, 16)}.${cardId}`;
const recall = (key: string) => { try { return readInProgress(localStorage.getItem(key)); } catch { return null; } };
const remember = (key: string, value: InProgress | null) => {
  try { if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { /* A private window keeps nothing; the trade still runs. */ }
};

function useSize() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 760px) and (min-aspect-ratio: 1/1)");
    const read = () => setWide(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return wide ? DESK : PHONE;
}

interface Line { part: CallPart; label: string; price: number }
function Chart({ card, shown, lines, onPrice, children, ...picture }: {
  card: ManageCard; shown: number; lines: readonly Line[]; bars?: number;
  position?: Parameters<typeof managePicture>[4];
  onPrice?: (price: number) => void; children?: ReactNode;
}) {
  const size = useSize();
  const { bars = size.bars, position } = picture;
  const fit = lines.map((line) => line.price).join(",");
  const drawn = useMemo(() => managePicture(card, shown, { ...size, bars }, fit ? fit.split(",").map(Number) : [], position), [card, shown, size, bars, fit, position]);
  return (
    <div className={`swipe-call-chart manage-chart${onPrice ? "" : " still"}`}
      onClick={onPrice && ((event) => {
        const box = event.currentTarget.getBoundingClientRect(), share = (event.clientY - box.top) / box.height;
        if (isPriceTap(drawn.scale, share)) onPrice(priceAt(drawn.scale, share));
      })}>
      <div role="img" aria-label={`MES 5-minute candles. Last price ${drawn.scale.last.toFixed(2)}.`} dangerouslySetInnerHTML={{ __html: drawn.svg }} />
      {lines.map(({ part, label, price }) => {
        const { share, off } = lineAt(drawn.scale, price);
        return (
          <span key={`${part}-${label}`} className="swipe-call-line" style={{ top: `${share * 100}%`, borderColor: COLOR[part], borderTopStyle: off ? "dotted" : "solid" }}>
            <b style={{ background: COLOR[part] }}>{label}{off}</b>
          </span>
        );
      })}
      {children}
    </div>
  );
}

/** Before the trade: side, entry, stop and target, or a pass. */
function PlanStep({ card, saving, onTake, onPass }: {
  card: ManageCard; saving: boolean;
  onTake: (draft: CallDraft, words: string) => void;
  onPass: (why: string) => void;
}) {
  const [draft, setDraft] = useState<CallDraft>({ call: { entry: card.last, stop: null, target: null }, own: { stop: false, target: false } });
  const [active, setActive] = useState<CallPart>("stop");
  const [words, setWords] = useState("");
  const [passing, setPassing] = useState(false);
  const passAt = useRef(0);
  const { call } = draft, problem = callProblem(call);
  const side = call.stop === null || call.stop === call.entry ? null : call.stop < call.entry ? "long" : "short";
  const set = (part: CallPart, price: number) => setDraft((now) => movePart(now, part, price));
  const tap = (price: number) => { set(active, price); if (active === "stop" && !draft.own.target) setActive("target"); };
  const nudge = (ticks: number) => { const price = call[active]; if (price !== null) set(active, price + ticks * CALL_TICK); };
  const lines = PARTS.flatMap(({ part, label }) => (call[part] === null ? [] : [{ part, label, price: call[part]! }]));

  return (
    <>
      <Chart card={card} shown={0} lines={lines} onPrice={passing ? undefined : tap} />
      <div className="swipe-call-actions">
        {passing ? (
          <div className="studio-decisions swipe-choices with-zoom" role="group" aria-label="Why pass?">
            {/* A double tap on Pass must not pick the reason that lands under it. */}
            {PASS_REASONS.map((why) => (
              <button key={why} type="button" disabled={saving} onClick={(event) => { if (event.timeStamp - passAt.current >= SWIPE_SETTLE_MS) onPass(why); }}>
                {why[0].toUpperCase() + why.slice(1)}
              </button>
            ))}
            <button type="button" disabled={saving} onClick={() => setPassing(false)}>Go back</button>
          </div>
        ) : (
          <>
            <div className="swipe-call-parts">
              {PARTS.map(({ part, label }) => (
                <button key={part} type="button" aria-pressed={active === part} style={active === part ? { borderColor: COLOR[part] } : undefined} onClick={() => setActive(part)}>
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
              <button type="button" className="studio-save-btn" disabled={problem !== null} onClick={() => onTake(draft, words)}>Take it</button>
              <button type="button" className="swipe-zoom" onClick={(event) => { passAt.current = event.timeStamp; setPassing(true); }}>Pass</button>
            </div>
          </>
        )}
      </div>
      <input className="swipe-call-words" aria-label="Why (optional)" placeholder="Why (optional)" value={words} maxLength={MANAGE_WORDS_MAX} onChange={(event) => setWords(event.target.value)} />
    </>
  );
}

function statusLine(state: TradeState, shown: number): string {
  if (state.status === "waiting") return `Order waiting. ${shown} minutes gone.`;
  const total = state.banked + state.open;
  return `${inR(total)} now${state.left < 1 ? `, half already sold for ${inR(state.banked)}` : ""}. Best so far ${inR(state.best)}. ${shown - (state.filled ?? 0)} minutes in.`;
}

/** The trade is on: one candle at a time, and whatever he does with it. */
function RunStep({ card, run, state, onChange }: { card: ManageCard; run: InProgress; state: TradeState; onChange: (next: InProgress) => void }) {
  const { plan, moves, shown } = run;
  const [moving, setMoving] = useState<{ part: "stop" | "target"; price: number } | null>(null);
  const long = plan.side === "long", last = priceShown(card, shown), waiting = state.status === "waiting";
  const full = moves.length >= MAX_MOVES - 1; // The last one is kept for getting out.
  const step = (candles: number) => { setMoving(null); onChange({ ...run, shown: advance(card, plan, moves, shown, candles) }); };
  const act = (move: Move) => { setMoving(null); onChange({ ...run, moves: withMove(moves, move) }); };
  const candles = fiveMinute(card.minutes.slice(0, shown)), candle = candles[candles.length - 1];
  const behind = candle && (long ? candle.low - CALL_TICK : candle.high + CALL_TICK);
  const tighter = (price: number) => (long ? price > state.stop : price < state.stop);
  const reference = waiting ? plan.entry : last;
  const canStop = (price: number | undefined) => price !== undefined && !full && !waiting && tighter(price) && moveProblem(plan, "stop", price, reference) === null;
  const lines: Line[] = [
    { part: "entry", label: "Entry", price: plan.entry },
    { part: "stop", label: "Stop", price: moving?.part === "stop" ? moving.price : state.stop },
    { part: "target", label: "Target", price: moving?.part === "target" ? moving.price : state.target },
  ];
  const problem = moving && moveProblem(plan, moving.part, moving.price, reference);

  return (
    <>
      <Chart card={card} shown={shown} lines={lines} onPrice={moving ? (price) => setMoving({ ...moving, price }) : undefined} />
      <div className="swipe-call-actions">
        <p className="studio-note manage-status" role="status">{problem ?? (moving ? `Tap the chart for your new ${moving.part}: ${moving.price.toFixed(2)}.` : full ? "That is as many moves as one trade can hold. Play it on, or get out." : statusLine(state, shown))}</p>
        {moving ? (
          <div className="manage-buttons">
            <button type="button" className="tick" aria-label="One tick down" onClick={() => setMoving({ ...moving, price: moving.price - CALL_TICK })}>−</button>
            <button type="button" className="tick" aria-label="One tick up" onClick={() => setMoving({ ...moving, price: moving.price + CALL_TICK })}>+</button>
            <button type="button" onClick={() => setMoving(null)}>Go back</button>
            <button type="button" className="main" disabled={problem !== null} onClick={() => act({ at: shown, do: moving.part, price: moving.price })}>{`Set ${moving.part}`}</button>
          </div>
        ) : (
          <div className="manage-buttons">
            <button type="button" className="main half" onClick={() => step(1)}>Next candle</button>
            <button type="button" className="half" onClick={() => step(3)}>Skip 15 min</button>
            {!waiting && <button type="button" disabled={!canStop(plan.entry)} onClick={() => act({ at: shown, do: "stop", price: plan.entry })}>Stop to entry</button>}
            {!waiting && <button type="button" disabled={!canStop(behind)} onClick={() => act({ at: shown, do: "stop", price: behind! })}>{long ? "Stop under candle" : "Stop over candle"}</button>}
            <button type="button" disabled={full} onClick={() => setMoving({ part: "stop", price: state.stop })}>Move stop</button>
            <button type="button" disabled={full} onClick={() => setMoving({ part: "target", price: state.target })}>Move target</button>
            {!waiting && <button type="button" disabled={full || shown === 0 || state.left < 1} onClick={() => act({ at: shown, do: "half" })}>Take half</button>}
            {!waiting && <button type="button" disabled={shown === 0} onClick={() => act({ at: shown, do: "out" })}>Get out</button>}
            {waiting && <button type="button" onClick={() => act({ at: shown, do: "cancel" })}>Cancel order</button>}
          </div>
        )}
      </div>
    </>
  );
}

interface Finished { card: ManageCard; answer: ManageAnswer }
const ENDED: Record<ManageAnswer["ending"], string> = {
  stop: "Your stop was hit.", target: "Your target was hit.", out: "You got out.", flat: "The day was over, so the trade was closed at 3:10.",
  not_filled: "Your order never filled.", cancelled: "You cancelled the order.",
};

function RunCard({ deck, card, seen, onSave, onFinished, onReload }: {
  deck: SwipeTrainerDeck; card: SwipeTrainerCard; seen: number;
  onSave: (verdict: SwipeVerdict, reason?: string) => SwipeSaveResult | Promise<SwipeSaveResult>;
  onFinished: (finished: Finished) => void;
  onReload: () => void;
}) {
  const key = keyFor(deck, card.card_id);
  const [day, setDay] = useState<ManageCard | null | undefined>(undefined);
  const [run, setRun] = useState<InProgress | null>(() => recall(key));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(false);
  /** When the clock for the present step started, less what was already counted. */
  const since = useRef(0);
  useEffect(() => {
    let live = true;
    loadManageCard(card.picture.src).catch(() => null).then((got) => { if (live) { since.current = Date.now(); setDay(got); } });
    return () => { live = false; };
  }, [card.picture.src]);

  const save = async (verdict: SwipeVerdict, reason?: string) => {
    setSaving(true);
    setProblem(false);
    const result = await onSave(verdict, reason);
    setSaving(false);
    const kept = result === "saved" || result === "already_answered";
    if (kept) remember(key, null); else setProblem(true);
    return result;
  };
  const finish = async (now: InProgress, end: TradeState, on: ManageCard) => {
    const answer: ManageAnswer = {
      plan: now.plan, own: now.own, moves: now.moves, ending: end.ending!, shown: now.shown, r: end.banked, best: end.best, worst: end.worst,
      rules: end.ending === "cancelled" ? null : runRules(on, now.plan), seconds: now.seconds, seen, words: now.words,
    };
    // Only a trade that was saved here shows its ending. One already answered elsewhere keeps that answer.
    if (await save("something_here", manageReason(answer)) === "saved") onFinished({ card: on, answer });
  };
  const change = (next: InProgress, on: ManageCard) => {
    const spent = (Date.now() - since.current) / 1000;
    since.current = Date.now();
    const timed: InProgress = { ...next, seconds: [next.seconds[0], next.seconds[1] + spent] };
    remember(key, timed);
    setRun(timed);
    const end = runTrade(on, timed.plan, timed.moves, timed.shown);
    if (end.status === "done") void finish(timed, end, on);
  };

  if (day === undefined) return <p className="studio-note" role="status">Loading the chart…</p>;
  if (day === null) {
    return (
      <>
        <p role="alert" className="swipe-missing">This chart did not load.</p>
        <button type="button" className="studio-save-btn" onClick={onReload}>Load it again</button>
        <button type="button" className="studio-quiet-btn" disabled={saving} onClick={() => void save("cant_tell")}>Skip this chart</button>
        {problem && <p role="alert" className="swipe-problem">That was not saved, so this chart is still open. Try again.</p>}
      </>
    );
  }
  const state = run && runTrade(day, run.plan, run.moves, run.shown);
  return (
    <>
      {!run || !state ? (
        <PlanStep card={day} saving={saving} onPass={(why) => void save("nothing_here", why)} onTake={(draft, words) => {
          const { entry, stop, target } = draft.call;
          const plan = readPlan({ side: stop! < entry ? "long" : "short", entry, stop, target });
          if (!plan) return;
          const first: InProgress = { plan, own: draft.own, moves: [], shown: 0, seconds: [(Date.now() - since.current) / 1000, 0], words: words.trim() };
          since.current = Date.now();
          remember(key, first);
          setRun(first);
        }} />
      ) : state.status === "done" ? (
        <>
          {/* Nothing after his exit shows until the answer is kept. */}
          <Chart card={day} shown={state.exits.at(-1)?.minute ?? run.shown} lines={[{ part: "entry", label: "Entry", price: run.plan.entry }]} />
          <p className="studio-note" role="status">{ENDED[state.ending!]} {saving ? "Saving…" : ""}</p>
          {!saving && <button type="button" className="studio-save-btn" onClick={() => void finish(run, state, day)}>Save this trade</button>}
        </>
      ) : <RunStep card={day} run={run} state={state} onChange={(next) => change(next, day)} />}
      {problem && <p role="alert" className="swipe-problem">That was not saved, so this chart is still open. Try again.</p>}
      {!run && card.story && <p className="studio-note">{card.story}</p>}
    </>
  );
}

/** The rest of the day, with what he did on it. */
function Reveal({ finished: { card, answer }, sitting, onNext }: { finished: Finished; sitting: ReactNode; onNext: () => void }) {
  const { plan } = answer, all = card.minutes.length;
  const at = useRef(0);
  useEffect(() => { at.current = performance.now(); }, []);
  const end = useMemo(() => runTrade(card, plan, answer.moves, answer.shown), [card, plan, answer]);
  const exit = end.exits[end.exits.length - 1];
  const position = useMemo(() => {
    if (!exit || end.filled === null) return undefined;
    const when = (minute: number) => new Date(card.at + minute * 60_000).toISOString();
    return {
      side: plan.side, entry: plan.entry, stop: plan.stop, target: plan.target, entry_at: when(end.filled), exit: exit.price, exit_at: when(Math.max(end.filled + 1, exit.minute)),
      ...(end.exits.length > 1 ? { partial_exits: end.exits.slice(0, -1).map((x) => ({ price: x.price, at: when(x.minute) })) } : {}),
    };
  }, [card, plan, end, exit]);
  const after = exit ? card.minutes.slice(exit.minute) : [];
  const s = plan.side === "long" ? 1 : -1;
  const onward = after.length ? Math.max(0, ...after.map((b) => s * ((s > 0 ? b.high : b.low) - exit.price))) / riskOf(plan) : 0;
  const against = after.length ? Math.max(0, ...after.map((b) => s * (exit.price - (s > 0 ? b.low : b.high)))) / riskOf(plan) : 0;
  return (
    <>
      <Chart card={card} shown={all} lines={[]} bars={Math.min(130, all / CANDLE_MINUTES + 24)} position={position} />
      <h2>{end.filled === null ? "No trade" : inR(answer.r)}</h2>
      <p className="studio-note">
        {ENDED[answer.ending]}
        {end.filled !== null && ` While you were in, the best was ${inR(answer.best)} and the worst ${inR(answer.worst)}.`}
        {after.length > 0 && ` After you were out it went ${onward.toFixed(1)}R further your way at most, and ${against.toFixed(1)}R against you.`}
      </p>
      {sitting}
      <button type="button" className="studio-save-btn" onClick={(event) => { if (event.timeStamp - at.current >= SWIPE_SETTLE_MS) onNext(); }}>Next chart</button>
    </>
  );
}

function Sitting({ answers }: { answers: readonly ManageAnswer[] }) {
  const sum = sessionSummary(answers);
  if (sum.trades === 0) return null;
  return (
    <section className="manage-sitting" aria-label="Your last trades beside fixed rules">
      <h3>{`Your last ${sum.trades} trades, average each`}</h3>
      <dl>
        <div><dt>You</dt><dd>{inR(sum.yours)}</dd></div>
        {(Object.keys(RULE_WORDS) as RuleName[]).map((rule) => <div key={rule}><dt>{RULE_WORDS[rule]}</dt><dd>{inR(sum.rules[rule])}</dd></div>)}
      </dl>
      <p className="studio-note">Same entries and first stops. {sum.trades} trades is too few to pick a winner.</p>
    </section>
  );
}

export function ManageDeck({ deck, store, onReload }: { deck: SwipeTrainerDeck; store: SwipeAnswerStore; onReload: () => void }) {
  const { hydrated, judgments } = useSwipeTrainer(store);
  const [finished, setFinished] = useState<Finished | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const next = nextSwipeCard(deck, judgments), total = deck.cards.length;
  const trades = judgments.flatMap((j) => (j.verdict === "something_here" ? parseManageReason(j.reason) ?? [] : []));
  const filled = trades.filter((t) => t.ending !== "cancelled" && t.ending !== "not_filled");
  const mine = finished && finished.answer.ending !== "cancelled" && finished.answer.ending !== "not_filled";
  const place = finished ? "shown" : next?.card.card_id;
  useEffect(() => { if (place) top.current?.scrollIntoView({ block: "start" }); }, [place]);

  return (
    <div className="studio-page swipe-page manage-page">
      <header className="studio-hero"><p className="studio-eyebrow">Run the trade · real charts</p><h1>{deck.question}</h1></header>
      <div ref={top} className="swipe-status" role="status">
        <span className="studio-count">{finished ? "What happened" : next ? `Chart ${next.index + 1} of ${total}` : "Finished"}</span>
        {filled.length > 0 && <span className="swipe-last">{`${filled.length} ${filled.length === 1 ? "trade" : "trades"} done`}</span>}
      </div>
      {!hydrated ? <p className="studio-note" role="status">Loading the charts…</p> : (
        <article className="studio-article swipe-card">
          {finished ? (
            <Reveal finished={finished} onNext={() => setFinished(null)} sitting={mine && filled.length > 0 && filled.length % SITTING === 0 ? <Sitting answers={filled.slice(-SITTING)} /> : null} />
          ) : next ? (
            <RunCard key={next.card.card_id} deck={deck} card={next.card} seen={trades.length} onReload={onReload} onFinished={setFinished}
              onSave={(verdict, reason) => store.answer({ card_id: next.card.card_id, verdict, reason })} />
          ) : (
            <>
              <h2>{`All ${total} charts done`}</h2>
              <p className="studio-note">Your trades are saved.</p>
              <Sitting answers={filled} />
              <Link href="/experiences" className="studio-quiet-btn">Back to Experiences</Link>
            </>
          )}
        </article>
      )}
      <p className="studio-honesty">Real days with the date hidden and the prices moved. Costs are taken off. {`Deck ${deck.deck_id}, version ${deck.deck_version.slice(0, 8)}.`}</p>
    </div>
  );
}

export function ManageTrainer() {
  const [source, setSource] = useState<SwipeSource | null>(null);
  const load = useCallback(() => { void openBrowserSwipeSource("manage").then(setSource); }, []);
  useEffect(load, [load]);
  const reload = () => { setSource(null); load(); };
  if (source?.kind === "real") return <ManageDeck deck={source.deck} store={source.store} onReload={reload} />;
  return (
    <div className="studio-page swipe-page">
      <header className="studio-hero"><p className="studio-eyebrow">Run the trade</p>{source?.kind === "demo" && <h1>No charts here yet</h1>}</header>
      {source?.kind === "demo" ? <p className="studio-note">{source.signedIn ? "A deck shows up here once one is loaded." : "Sign in to see your deck."}</p>
        : source ? (
          <section className="studio-article swipe-card">
            <p role="alert" className="swipe-missing">Your deck could not be loaded. No answers were lost.</p>
            <button type="button" className="studio-save-btn" onClick={reload}>Try again</button>
          </section>
        ) : <p className="studio-note" role="status">Loading the charts…</p>}
    </div>
  );
}
