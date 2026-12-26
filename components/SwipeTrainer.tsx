"use client";
// Swipe trainer: one picture, one question, one answer at a time. Rules live in lib/swipe-trainer.ts.
// Signed in, it shows the owner's seeded deck and saves each answer to the durable store. Otherwise it shows a made-up
// deck whose answers stay on this device.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EYE_SWIPE_IGNORE_SELECTOR } from "@/lib/eye/swipe";
import { eyeSwipeDirection } from "@/lib/eye/view";
import {
  SWIPE_REASON_MAX, SWIPE_SETTLE_MS, SWIPE_VERDICT_LABELS, nextSwipeCard, swipeTrainerVerdict, swipeVerdictAllowed,
  type SwipePictureState, type SwipeTrainerCard, type SwipeTrainerDeck, type SwipeVerdict,
} from "@/lib/swipe-trainer";
import { SWIPE_DEMO_DECK } from "@/lib/swipe-trainer-demo";
import { CALL_VERDICT_LABELS, isCallDeck, readCallCaption } from "@/lib/swipe-call";
import { STOPS_VERDICT_LABELS, isStopsDeck, stopsReason } from "@/lib/swipe-stops";
import { SwipeCallForm } from "@/components/SwipeCallForm";
import { openBrowserSwipeSource, type SwipeAnswerStore, type SwipeSource } from "@/lib/swipe-trainer-durable";
import { createSwipeTrainerStore, useSwipeTrainer, type SwipeSaveResult } from "@/lib/swipe-trainer-store";

const labelsFor = (deck: SwipeTrainerDeck) => (isCallDeck(deck) ? CALL_VERDICT_LABELS : isStopsDeck(deck) ? STOPS_VERDICT_LABELS : SWIPE_VERDICT_LABELS);

const demoStore = createSwipeTrainerStore(SWIPE_DEMO_DECK);
/** Cards whose picture already got one automatic reload, so a picture that is really gone cannot loop. */
const reloadedFor = new Set<string>();

function SwipeCard({ card, labels, call, stops, onAnswer, onReload }: {
  card: SwipeTrainerCard;
  labels: Record<SwipeVerdict, string>;
  /** A call deck asks pass or take, and a take is tapped on the chart. */
  call: boolean;
  /** A stops deck asks leave or tighten. Tighten saves at once; words are optional. */
  stops: boolean;
  onAnswer: (verdict: SwipeVerdict, reason?: string) => SwipeSaveResult | Promise<SwipeSaveResult>;
  /** Fetches the deck again, with fresh picture links. */
  onReload?: () => void;
}) {
  const [picture, setPicture] = useState<SwipePictureState>("loading");
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const start = useRef<{ x: number; y: number; at: number } | null>(null);
  const shownAt = useRef(0);
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { shownAt.current = performance.now(); }, []);
  const submit = useRef<HTMLButtonElement>(null);
  // Bring Save above the bottom bar, then give the box the focus without scrolling away from it.
  useEffect(() => {
    if (!reasonOpen) return;
    reasonBox.current?.focus({ preventScroll: true });
    submit.current?.scrollIntoView({ block: "nearest" });
  }, [reasonOpen]);
  const { words: caption, scale } = readCallCaption(card.caption);

  // Event times share the clock of performance.now().
  const settled = (state: SwipePictureState, at: number) => {
    shownAt.current = at;
    setPicture(state);
    // Picture links last an hour, and a long sitting outlives them: fetch fresh ones once.
    if (state === "failed" && onReload && !reloadedFor.has(card.card_id)) { reloadedFor.add(card.card_id); onReload(); }
  };
  const save = async (verdict: SwipeVerdict, words?: string) => {
    if (saving) return;
    setSaving(true);
    const result = await onAnswer(verdict, words);
    setSaving(false);
    if (result === "not_saved" || result === "invalid") setProblem("That answer was not saved, so this card is still open. Try again.");
  };
  const choose = (verdict: SwipeVerdict) => {
    if (saving) return;
    setProblem(null);
    if (verdict === "something_here" && stops) void save(verdict, stopsReason());
    else if (verdict === "something_here") setReasonOpen(true);
    else void save(verdict);
  };
  const tap = (verdict: SwipeVerdict, at: number) => { if (at - shownAt.current >= SWIPE_SETTLE_MS) choose(verdict); };

  return (
    <article className="studio-article swipe-card"
      onTouchStart={(event) => {
        const touch = event.changedTouches[0];
        const onControl = event.target instanceof Element && event.target.closest(EYE_SWIPE_IGNORE_SELECTOR) !== null;
        // A second finger makes it a pinch, which cancels the swipe.
        start.current = touch && event.touches.length === 1 && !onControl ? { x: touch.clientX, y: touch.clientY, at: event.timeStamp } : null;
      }}
      onTouchCancel={() => { start.current = null; }}
      onTouchEnd={(event) => {
        const from = start.current;
        const touch = event.changedTouches[0];
        start.current = null;
        if (!from || !touch) return;
        const verdict = swipeTrainerVerdict(eyeSwipeDirection(touch.clientX - from.x, touch.clientY - from.y), {
          picture, reasonOpen, zoom: window.visualViewport?.scale ?? 1, shownForMs: from.at - shownAt.current,
        });
        if (verdict) choose(verdict);
      }}>
      {reasonOpen && call && scale ? (
        <SwipeCallForm scale={scale} src={card.picture.src} alt={`${caption}. ${card.story ?? ""}`} saving={saving}
          onSave={(words) => void save("something_here", words)} onBack={() => setReasonOpen(false)} />
      ) : picture === "failed" ? (
        <>
          <p role="status" className="swipe-missing">This picture did not load, so there is nothing to judge. {onReload ? "Load it again, or choose" : "Choose"} Can&apos;t tell to move on.</p>
          {onReload && <button type="button" className="studio-quiet-btn" onClick={onReload}>Load it again</button>}
        </>
      ) : (
        <picture>
          {card.wide && <source media="(min-width: 760px)" srcSet={card.wide.src} width={card.wide.width} height={card.wide.height} />}
          <img className="studio-shot" src={card.picture.src} width={card.picture.width} height={card.picture.height}
            alt={`${caption}. ${card.story ?? ""}`} draggable={false}
            onLoad={(event) => settled("ready", event.timeStamp)} onError={(event) => settled("failed", event.timeStamp)} />
        </picture>
      )}
      <p className="studio-note">{card.story ?? caption}</p>
      {reasonOpen && call && scale ? null : reasonOpen ? (
        <form className="studio-read" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) void save("something_here", stops ? stopsReason(reason) : reason); }}>
          <label htmlFor="swipe-reason">{stops ? "Why tighten?" : "What do you see?"}</label>
          <textarea id="swipe-reason" ref={reasonBox} rows={3} maxLength={stops ? SWIPE_REASON_MAX - stopsReason("x").length + 1 : SWIPE_REASON_MAX} value={reason}
            placeholder="Your own words" onChange={(event) => setReason(event.target.value)} />
          <button ref={submit} type="submit" className="studio-save-btn" disabled={saving || !reason.trim()}>{saving ? "Saving…" : `Save: ${labels.something_here.toLowerCase()}`}</button>
          <button type="button" className="studio-quiet-btn" disabled={saving} onClick={() => setReasonOpen(false)}>Go back</button>
        </form>
      ) : (
        <div className="studio-decisions swipe-choices">
          {(["nothing_here", "something_here", "cant_tell"] as const).map((verdict) => (
            <button key={verdict} type="button" disabled={saving || !swipeVerdictAllowed(verdict, picture)} onClick={(event) => tap(verdict, event.timeStamp)}>
              {verdict === "nothing_here" && <span aria-hidden="true">← </span>}
              {labels[verdict]}
              {verdict === "something_here" && <span aria-hidden="true"> →</span>}
            </button>
          ))}
        </div>
      )}
      {stops && !reasonOpen && <button type="button" className="studio-quiet-btn" disabled={saving || !swipeVerdictAllowed("something_here", picture)}
        onClick={() => { setProblem(null); setReasonOpen(true); }}>Tighten and say why</button>}
      {problem && <p role="alert" className="swipe-problem">{problem}</p>}
    </article>
  );
}

function SwipeDeckScreen({ deck, store, onReload, unseeded = false }: {
  deck: SwipeTrainerDeck;
  store: SwipeAnswerStore;
  /** Set for a real deck. Without it the deck is the made-up one. */
  onReload?: () => void;
  /** Signed in, but this sign-in has no deck. */
  unseeded?: boolean;
}) {
  const real = onReload !== undefined;
  const call = isCallDeck(deck);
  const stops = isStopsDeck(deck);
  const labels = labelsFor(deck);
  const { hydrated, judgments } = useSwipeTrainer(store);
  const [lastCardId, setLastCardId] = useState<string | null>(null);
  const [undoFailed, setUndoFailed] = useState(false);
  const next = nextSwipeCard(deck, judgments);
  const last = judgments.find((judgment) => judgment.card_id === lastCardId);
  const total = deck.cards.length;
  // Fetch the following picture early, so the next card opens without a wait.
  const upcoming = next ? deck.cards[next.index + 1]?.picture.src : undefined;
  useEffect(() => { if (real && upcoming) new Image().src = upcoming; }, [real, upcoming]);
  // Call and stops decks are long: each new card starts with its count, Undo, chart and buttons on screen.
  const status = useRef<HTMLDivElement>(null);
  const nextId = next?.card.card_id;
  useEffect(() => { if ((call || stops) && hydrated && nextId) status.current?.scrollIntoView({ block: "start" }); }, [call, stops, hydrated, nextId]);
  const undo = async (cardId: string) => {
    const undone = await store.undo(cardId);
    setUndoFailed(!undone);
    if (undone) setLastCardId(null);
  };

  return (
    <div className="studio-page swipe-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">Swipe trainer · {real ? "real charts" : "made-up charts"}</p>
        <h1>{deck.question}</h1>
      </header>
      {unseeded && <p role="status" className="studio-note">There is no real deck for this sign-in, so these are made-up practice charts.</p>}
      {hydrated && (
        <div ref={status} className="swipe-status" role="status">
          <span className="studio-count">{next ? `Card ${next.index + 1} of ${total}` : "Finished"}</span>
          {last && <span className="swipe-last">{`Saved: ${labels[last.verdict].toLowerCase()}`}</span>}
          {last && <button type="button" className="studio-quiet-btn" onClick={() => void undo(last.card_id)}>Undo</button>}
        </div>
      )}
      {undoFailed && <p role="alert" className="swipe-problem">That answer was not taken back. Try again.</p>}
      {!hydrated ? (
        <p className="studio-note" role="status">Loading the cards…</p>
      ) : next ? (
        <SwipeCard key={next.card.card_id} card={next.card} labels={labels} call={call} stops={stops} onReload={onReload} onAnswer={async (verdict, reason) => {
          const result = await store.answer({ card_id: next.card.card_id, verdict, reason });
          if (result === "saved") { setLastCardId(next.card.card_id); setUndoFailed(false); }
          return result;
        }} />
      ) : (
        <section className="studio-article swipe-card">
          <h2>{`All ${total} cards answered`}</h2>
          <p className="studio-note">{real
            ? "Your answers are saved. Next they get compared with what each chart did afterwards."
            : "These charts were made up, so your answers are only for trying the screen."}</p>
          {!real && <button type="button" className="studio-save-btn" onClick={() => { if (demoStore.clear()) setLastCardId(null); }}>Clear and start again</button>}
          <Link href="/experiences" className="studio-quiet-btn">Back to Experiences</Link>
        </section>
      )}
      <p className="studio-honesty">
        Swipe right {call ? "to take, left to pass" : stops ? "to tighten, left to leave the stop" : "for something here, left for nothing here"}, or use the buttons. {real ? `Answers are saved to your account. Deck ${deck.deck_id}, version ${deck.deck_version.slice(0, 8)}.` : "Answers stay on this device."}
      </p>
    </div>
  );
}

export function SwipeTrainer() {
  const [source, setSource] = useState<SwipeSource | null>(null);
  const load = useCallback(() => { void openBrowserSwipeSource().then(setSource); }, []);
  useEffect(load, [load]);
  const reload = () => { setSource(null); load(); };

  if (source?.kind === "real") return <SwipeDeckScreen deck={source.deck} store={source.store} onReload={reload} />;
  if (source?.kind === "demo") return <SwipeDeckScreen deck={SWIPE_DEMO_DECK} store={demoStore} unseeded={source.signedIn} />;
  return (
    <div className="studio-page swipe-page">
      <header className="studio-hero"><p className="studio-eyebrow">Swipe trainer</p></header>
      {source ? (
        <section className="studio-article swipe-card">
          <p role="alert" className="swipe-missing">Your deck could not be loaded. No answers were lost.</p>
          <button type="button" className="studio-save-btn" onClick={reload}>Try again</button>
        </section>
      ) : <p className="studio-note" role="status">Loading the cards…</p>}
    </div>
  );
}
