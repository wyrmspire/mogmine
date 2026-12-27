"use client";
// The yes/no swiper: drag the chart right for yes, left for no, and the next one is already there (Chris, 2026-12-26:
// "like tinder"). Nothing to type. A swipe never waits for the save; if one fails, that chart comes back.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { EYE_SWIPE_MAX_ZOOM } from "@/lib/eye/swipe";
import { SWIPE_SETTLE_MS, nextSwipeCard, type SwipeTrainerCard, type SwipeTrainerDeck, type SwipeVerdict } from "@/lib/swipe-trainer";
import { readCallCaption } from "@/lib/swipe-call";
import { SWIPE_DRAG_PX, YESNO_VERDICT_LABELS, dragVerdict, isYesNoDeck, yesNoReason } from "@/lib/swipe-yesno";
import type { SwipeAnswerStore } from "@/lib/swipe-trainer-durable";
import { useSwipeTrainer } from "@/lib/swipe-trainer-store";

const LEAVE_MS = 240;

export function SwipeStack({ deck, store, onReload, unseeded = false }: {
  deck: SwipeTrainerDeck;
  store: SwipeAnswerStore;
  /** Set for a real deck. Without it the charts are made up and answers stay on this device. */
  onReload?: () => void;
  unseeded?: boolean;
}) {
  const { hydrated, judgments } = useSwipeTrainer(store);
  /** Swiped, save not back yet. */
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState<{ card: SwipeTrainerCard; to: SwipeVerdict } | null>(null);
  const [last, setLast] = useState<{ id: string; order: number } | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Readonly<Record<string, "ready" | "failed">>>({});
  const [dx, setDx] = useState(0);
  const drag = useRef<{ id: number; x: number; y: number; at: number } | null>(null);
  const shownAt = useRef(0);
  const swipes = useRef(0);
  /** Pinched in: one finger pans the chart instead of swiping it. */
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const check = () => setZoomed(view.scale > EYE_SWIPE_MAX_ZOOM);
    check();
    view.addEventListener("resize", check);
    return () => view.removeEventListener("resize", check);
  }, []);

  const answered = new Set(judgments.map((judgment) => judgment.card_id));
  const open = deck.cards.filter((card) => !answered.has(card.card_id) && !sent.has(card.card_id));
  const [top, under] = open;
  const picture = top ? loaded[top.card_id] : undefined;
  const done = deck.cards.length - open.length;
  const finished = hydrated && !top && nextSwipeCard(deck, judgments) === null;

  // The clock starts when this chart is on top and can be seen.
  const topId = top?.card_id;
  useEffect(() => { shownAt.current = performance.now(); }, [topId, picture]);
  // A chart whose save failed can come back while the next one is being dragged. That drag belongs to neither.
  useEffect(() => { drag.current = null; setDx(0); }, [topId]);

  const answer = useCallback(async (card: SwipeTrainerCard, verdict: SwipeVerdict, at: number) => {
    const timed = verdict === "something_here" || (verdict === "nothing_here" && isYesNoDeck(deck));
    const reason = timed ? yesNoReason(verdict === "something_here" ? verdict : "nothing_here", at - shownAt.current) : "";
    const order = ++swipes.current;
    setProblem(null);
    setDx(0);
    setLeaving({ card, to: verdict });
    setSent((now) => new Set(now).add(card.card_id));
    const result = await store.answer({ card_id: card.card_id, verdict, reason });
    setSent((now) => { const rest = new Set(now); rest.delete(card.card_id); return rest; });
    // Saves can come back out of order. Undo is for the newest swipe.
    if (result === "saved") setLast((now) => (now && now.order > order ? now : { id: card.card_id, order }));
    else if (result !== "already_answered") { setLeaving((now) => (now?.card === card ? null : now)); setProblem("That one did not save, so it is back. Swipe it again."); }
  }, [deck, store]);

  const choose = useCallback((verdict: SwipeVerdict, at: number) => {
    if (undoing) return false;
    // A double tap must not answer a chart nobody has seen, and a chart that cannot be seen has no yes or no.
    if (!top || at - shownAt.current < SWIPE_SETTLE_MS || (verdict !== "cant_tell" && picture !== "ready")) return false;
    void answer(top, verdict, at);
    return true;
  }, [answer, picture, top, undoing]);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowRight") choose("something_here", event.timeStamp);
      if (event.key === "ArrowLeft") choose("nothing_here", event.timeStamp);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose]);

  const undo = async () => {
    if (!last || undoing || sent.size > 0) return;
    setUndoing(true);
    if (await store.undo(last.id)) { setLast(null); setLeaving(null); setProblem(null); }
    else setProblem("That answer was not taken back. Try again.");
    setUndoing(false);
  };

  const down = (event: ReactPointerEvent) => {
    // A second finger is a pinch, and a zoomed page is being panned.
    if (!event.isPrimary || event.button !== 0 || (window.visualViewport?.scale ?? 1) > EYE_SWIPE_MAX_ZOOM) { drag.current = null; setDx(0); return; }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent) => {
    if (drag.current?.id === event.pointerId) setDx(event.clientX - drag.current.x);
  };
  const up = (event: ReactPointerEvent) => {
    const from = drag.current;
    if (from?.id !== event.pointerId) return;
    drag.current = null;
    const verdict = dragVerdict(event.clientX - from.x, event.clientY - from.y, event.timeStamp - from.at);
    if (!verdict || !choose(verdict, event.timeStamp)) setDx(0);
  };
  const cancel = () => { drag.current = null; setDx(0); };

  const pull = Math.min(1, Math.abs(dx) / SWIPE_DRAG_PX);
  const shown = [leaving?.card, top, under].filter((card, i, all): card is SwipeTrainerCard => !!card && all.indexOf(card) === i);

  return (
    <div className="swipe-stack-page" data-zoomed={zoomed || undefined}>
      <div className="swipe-stack-head" role="status">
        <Link href="/experiences" aria-label="Back to Experiences">←</Link>
        <h1>{deck.question}</h1>
        {hydrated && <span className="studio-count">{top ? `${done + 1} of ${deck.cards.length}` : ""}</span>}
      </div>
      {unseeded && <p role="status" className="studio-note">There is no real deck for this sign-in, so these are made-up practice charts.</p>}
      {problem && <p role="alert" className="swipe-problem">{problem}</p>}
      {!hydrated ? <p className="studio-note" role="status">Loading the charts…</p> : finished ? (
        <section className="studio-article swipe-card">
          <h2>{`All ${deck.cards.length} done`}</h2>
          <p className="studio-note">{onReload ? "Every answer is saved." : "These charts were made up, so your answers are only for trying the screen."}</p>
          {last && <button type="button" className="studio-quiet-btn" onClick={() => void undo()}>Undo the last one</button>}
          <Link href="/experiences" className="studio-quiet-btn">Back to Experiences</Link>
        </section>
      ) : (
        <>
          {!top && !leaving && <p className="studio-note" role="status">Saving the last one…</p>}
          {/* The whole area takes the swipe, so a thumb that starts beside the chart still counts. */}
          <div className="swipe-stack" {...(top ? { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: cancel } : {})}>
            {shown.map((card, i) => {
              const gone = card === leaving?.card;
              const active = card === top && !gone;
              const shift = gone ? (leaving.to === "something_here" ? "120vw" : leaving.to === "nothing_here" ? "-120vw" : "0") : `${active ? dx : 0}px`;
              const words = `${readCallCaption(card.caption).words}`;
              return (
                <div key={card.card_id} className="swipe-stack-card" data-state={gone ? "gone" : active ? "top" : "under"} aria-hidden={!active}
                  style={{ zIndex: shown.length - i, transform: `translateX(${shift}) rotate(${gone ? 0 : active ? dx / 24 : 0}deg)`, transition: active && dx !== 0 ? "none" : undefined }}>
                  {loaded[card.card_id] === "failed" ? <div className="swipe-missing"><p>This chart did not load. Choose Can&apos;t tell to move on.</p>{active && onReload && <button type="button" className="studio-quiet-btn" onPointerDown={(event) => event.stopPropagation()} onClick={onReload}>Load it again</button>}</div> : (
                    <img src={card.picture.src} width={card.picture.width} height={card.picture.height} alt={active ? words : ""} draggable={false}
                      ref={(image) => { if (image?.complete && image.naturalWidth > 0 && !loaded[card.card_id]) setLoaded((now) => ({ ...now, [card.card_id]: "ready" })); }}
                      onLoad={() => setLoaded((now) => ({ ...now, [card.card_id]: "ready" }))}
                      onError={() => setLoaded((now) => ({ ...now, [card.card_id]: "failed" }))} />
                  )}
                  {active && dx !== 0 && <b className="swipe-stamp" data-side={dx > 0 ? "yes" : "no"} style={{ opacity: pull }} aria-hidden="true">{dx > 0 ? "YES" : "NO"}</b>}
                </div>
              );
            })}
          </div>
          <div className="swipe-stack-buttons">
            <button type="button" className="minor" disabled={!last || undoing || sent.size > 0} onClick={() => void undo()}>Undo</button>
            <button type="button" className="no" disabled={picture !== "ready"} onClick={(event) => choose("nothing_here", event.timeStamp)}>✕ {YESNO_VERDICT_LABELS.nothing_here}</button>
            <button type="button" className="yes" disabled={picture !== "ready"} onClick={(event) => choose("something_here", event.timeStamp)}>✓ {YESNO_VERDICT_LABELS.something_here}</button>
            <button type="button" className="minor" disabled={!top} onClick={(event) => choose("cant_tell", event.timeStamp)}>{YESNO_VERDICT_LABELS.cant_tell}</button>
          </div>
        </>
      )}
    </div>
  );
}
