"use client";
// Swipe trainer: one picture, one question, one answer at a time. Rules live in lib/swipe-trainer.ts.
// The deck is made up and answers stay on this device.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EYE_SWIPE_IGNORE_SELECTOR } from "@/lib/eye/swipe";
import { eyeSwipeDirection } from "@/lib/eye/view";
import {
  SWIPE_REASON_MAX, SWIPE_SETTLE_MS, SWIPE_VERDICT_LABELS, nextSwipeCard, swipeTrainerVerdict, swipeVerdictAllowed,
  type SwipePictureState, type SwipeTrainerCard, type SwipeVerdict,
} from "@/lib/swipe-trainer";
import { SWIPE_DEMO_DECK } from "@/lib/swipe-trainer-demo";
import { createSwipeTrainerStore, useSwipeTrainer, type SwipeSaveResult } from "@/lib/swipe-trainer-store";

const deck = SWIPE_DEMO_DECK;
const store = createSwipeTrainerStore(deck);

function SwipeCard({ card, onAnswer }: {
  card: SwipeTrainerCard;
  onAnswer: (verdict: SwipeVerdict, reason?: string) => SwipeSaveResult;
}) {
  const [picture, setPicture] = useState<SwipePictureState>("loading");
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const start = useRef<{ x: number; y: number; at: number } | null>(null);
  const shownAt = useRef(0);
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { shownAt.current = performance.now(); }, []);
  useEffect(() => { if (reasonOpen) reasonBox.current?.focus(); }, [reasonOpen]);

  // Event times share the clock of performance.now().
  const settled = (state: SwipePictureState, at: number) => { shownAt.current = at; setPicture(state); };
  const save = (verdict: SwipeVerdict, words?: string) => {
    const result = onAnswer(verdict, words);
    if (result === "not_saved" || result === "invalid") setProblem("That answer was not saved, so this card is still open. Try again.");
  };
  const choose = (verdict: SwipeVerdict) => {
    setProblem(null);
    if (verdict === "something_here") setReasonOpen(true);
    else save(verdict);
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
      {picture === "failed" ? (
        <p role="status" className="swipe-missing">This picture did not load, so there is nothing to judge. Choose Can&apos;t tell to move on.</p>
      ) : (
        <picture>
          {card.wide && <source media="(min-width: 760px)" srcSet={card.wide.src} width={card.wide.width} height={card.wide.height} />}
          <img className="studio-shot" src={card.picture.src} width={card.picture.width} height={card.picture.height}
            alt={`${card.caption}. ${card.story ?? ""}`} draggable={false}
            onLoad={(event) => settled("ready", event.timeStamp)} onError={(event) => settled("failed", event.timeStamp)} />
        </picture>
      )}
      <p className="studio-note">{card.story ?? card.caption}</p>
      {reasonOpen ? (
        <form className="studio-read" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) save("something_here", reason); }}>
          <label htmlFor="swipe-reason">What do you see?</label>
          <textarea id="swipe-reason" ref={reasonBox} rows={3} maxLength={SWIPE_REASON_MAX} value={reason}
            placeholder="Your own words" onChange={(event) => setReason(event.target.value)} />
          <button type="submit" className="studio-save-btn" disabled={!reason.trim()}>Save: something here</button>
          <button type="button" className="studio-quiet-btn" onClick={() => setReasonOpen(false)}>Go back</button>
        </form>
      ) : (
        <div className="studio-decisions swipe-choices">
          {(["nothing_here", "something_here", "cant_tell"] as const).map((verdict) => (
            <button key={verdict} type="button" disabled={!swipeVerdictAllowed(verdict, picture)} onClick={(event) => tap(verdict, event.timeStamp)}>
              {verdict === "nothing_here" && <span aria-hidden="true">← </span>}
              {SWIPE_VERDICT_LABELS[verdict]}
              {verdict === "something_here" && <span aria-hidden="true"> →</span>}
            </button>
          ))}
        </div>
      )}
      {problem && <p role="alert" className="swipe-problem">{problem}</p>}
    </article>
  );
}

export function SwipeTrainer() {
  const { hydrated, judgments } = useSwipeTrainer(store);
  const [lastCardId, setLastCardId] = useState<string | null>(null);
  const next = nextSwipeCard(deck, judgments);
  const last = judgments.find((judgment) => judgment.card_id === lastCardId);
  const total = deck.cards.length;

  return (
    <div className="studio-page swipe-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">Swipe trainer · made-up charts</p>
        <h1>{deck.question}</h1>
      </header>
      {hydrated && (
        <div className="swipe-status" role="status">
          <span className="studio-count">{next ? `Card ${next.index + 1} of ${total}` : "Finished"}</span>
          {last && <span className="swipe-last">{`Saved: ${SWIPE_VERDICT_LABELS[last.verdict].toLowerCase()}`}</span>}
          {last && <button type="button" className="studio-quiet-btn" onClick={() => { if (store.undo(last.card_id)) setLastCardId(null); }}>Undo</button>}
        </div>
      )}
      {!hydrated ? (
        <p className="studio-note" role="status">Loading the cards…</p>
      ) : next ? (
        <SwipeCard key={next.card.card_id} card={next.card} onAnswer={(verdict, reason) => {
          const result = store.answer({ card_id: next.card.card_id, verdict, reason });
          if (result === "saved") setLastCardId(next.card.card_id);
          return result;
        }} />
      ) : (
        <section className="studio-article swipe-card">
          <h2>{`All ${total} cards answered`}</h2>
          <p className="studio-note">These charts were made up, so your answers are only for trying the screen.</p>
          <button type="button" className="studio-save-btn" onClick={() => { if (store.clear()) setLastCardId(null); }}>Clear and start again</button>
          <Link href="/experiences" className="studio-quiet-btn">Back to Experiences</Link>
        </section>
      )}
      <p className="studio-honesty">
        Swipe right for something here, left for nothing here, or use the buttons. Answers stay on this device.
      </p>
    </div>
  );
}
