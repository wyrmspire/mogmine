"use client";
// Swipe Lab: what his swipes are for, what they taught us, and what to ask next. Rules live in lib/swipe/lab.ts.
// Campaigns, ideas and observations are memory entries; his replies save through the same store as the Memory page.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { hydrateMemories, saveMemory, useMemoriesStore } from "@/lib/memories-store";
import { confirmMemory, rejectMemory } from "@/lib/memory-actions";
import type { MemoryEntry } from "@/lib/memory";
import { buildSwipeLab, replyToObservation, type LabCampaign, type LabIdea, type LabObservation, type ObservationReply } from "@/lib/swipe/lab";
import type { SwipeLabDeck } from "@/lib/swipe/lab-read";
import { loadSwipeLabDecks } from "@/lib/swipe/lab-source";

const DECK_PAGE = { swipe: "/experiences/swipe", place: "/experiences/place", manage: "/experiences/manage" } as const;
const STATE_WORDS: Record<LabCampaign["state"], string> = { planned: "No cards yet", waiting: "Ready to swipe", started: "Part done", finished: "Finished" };
const REPLY_WORDS: Record<Exclude<ObservationReply, null>, string> = { me: "That's me", depends: "Depends", wrong: "You've got me wrong" };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Save = (next: MemoryEntry, before: MemoryEntry) => Promise<boolean>;

function Deck({ deck }: { deck: SwipeLabDeck }) {
  const left = deck.card_count - deck.answered;
  return (
    <div className="swlab-deck">
      <p>{deck.question}</p>
      <progress max={deck.card_count} value={deck.answered} aria-label={`${deck.answered} of ${deck.card_count} cards answered`} />
      <div className="swlab-meta"><span>{`${deck.answered} of ${deck.card_count} cards`}</span>{left > 0 && !deck.next && <span>Opens after the deck ahead of it</span>}</div>
      {deck.next && <Link href={DECK_PAGE[deck.kind]} className="studio-save-btn swlab-go">{deck.answered > 0 ? `Keep going: ${left} left` : "Start swiping"}</Link>}
    </div>
  );
}

function Observation({ item, busy, onReply }: { item: LabObservation; busy: boolean; onReply(reply: Exclude<ObservationReply, null>, words?: string): void }) {
  const [asking, setAsking] = useState(false);
  const [words, setWords] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (asking) box.current?.focus(); }, [asking]);
  const { entry, cards, reply } = item;
  return (
    <div className="swlab-seen">
      <h4>{entry.title}</h4>
      <p>{entry.body}</p>
      {cards !== null && <div className="swlab-meta"><span>{`From ${plural(cards, "card")}`}</span></div>}
      {reply && <div className="swlab-said"><span>{`You said: ${REPLY_WORDS[reply]}`}</span></div>}
      {reply ? null : asking ? (
        <form className="swlab-deck" onSubmit={(event) => { event.preventDefault(); onReply("depends", words); }}>
          <label htmlFor={`depends-${entry.id}`}>What does it depend on?</label>
          <textarea id={`depends-${entry.id}`} ref={box} rows={3} maxLength={1000} value={words} placeholder="Your own words, or leave it blank" onChange={(event) => setWords(event.target.value)} />
          <div className="swlab-replies two">
            <button type="submit" disabled={busy}>Save: depends</button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)}>Go back</button>
          </div>
        </form>
      ) : (
        <div className="swlab-replies" role="group" aria-label="Is this right?">
          <button type="button" disabled={busy} onClick={() => onReply("me")}>{REPLY_WORDS.me}</button>
          <button type="button" disabled={busy} onClick={() => setAsking(true)}>{REPLY_WORDS.depends}</button>
          <button type="button" disabled={busy} onClick={() => onReply("wrong")}>{REPLY_WORDS.wrong}</button>
        </div>
      )}
    </div>
  );
}

function Idea({ idea, children }: { idea: LabIdea; children?: React.ReactNode }) {
  return (
    <article className="swlab-card">
      <h3>{idea.entry.title}</h3>
      <p>{idea.entry.body}</p>
      <div className="swlab-meta">
        {idea.types.map((type) => <span key={type}>{type}</span>)}
        {idea.campaign && <span>{`For: ${idea.campaign}`}</span>}
        {idea.by && <span>{`From ${idea.by}`}</span>}
      </div>
      {children}
    </article>
  );
}

export function SwipeLab() {
  const memories = useMemoriesStore();
  const [decks, setDecks] = useState<Awaited<ReturnType<typeof loadSwipeLabDecks>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<MemoryEntry | null>(null);
  const load = useCallback(() => { void loadSwipeLabDecks().then(setDecks); }, []);
  useEffect(() => { hydrateMemories(); load(); }, [load]);
  const lab = useMemo(() => (Array.isArray(decks) ? buildSwipeLab(memories.items, decks) : null), [memories.items, decks]);

  const save: Save = async (next, before) => {
    setBusy(true);
    const saved = await saveMemory(next);
    setBusy(false);
    setProblem(saved ? null : "That was not saved. Try again.");
    if (saved) setUndo(before);
    return saved !== null;
  };
  const apply = (result: { ok: true; value: MemoryEntry } | { ok: false; message: string }, before: MemoryEntry) => {
    if (result.ok) void save(result.value, before); else setProblem(result.message);
  };
  const now = () => new Date().toISOString();
  const takeBack = async () => {
    if (!undo) return;
    if (await save({ ...undo, updated_at: now() }, undo)) setUndo(null);
  };

  return (
    <div className="studio-page swipe-page">
      <header className="studio-hero"><p className="studio-eyebrow">Swipe Lab</p><h1>What your swipes are teaching us</h1></header>
      {problem && <p role="alert" className="swipe-problem">{problem}</p>}
      {decks === null && <p className="studio-note" role="status">Loading your decks…</p>}
      {decks === "signed-out" && <p className="studio-note">Sign in to see your swipes.</p>}
      {decks === "error" && (
        <section className="studio-article swipe-card">
          <p role="alert" className="swipe-missing">Your decks could not be loaded. No answers were lost.</p>
          <button type="button" className="studio-save-btn" onClick={() => { setDecks(null); load(); }}>Try again</button>
        </section>
      )}
      {lab && (
        <>
          <section className="swlab-section" aria-label="Campaigns">
            <h2>Campaigns</h2>
            {lab.campaigns.length === 0 && <p className="studio-note">None yet. A campaign is one thing we want to learn about how you decide.</p>}
            {lab.campaigns.map((campaign) => (
              <article key={campaign.slug} className="swlab-card">
                <div className="swlab-meta"><span className="studio-badge">{STATE_WORDS[campaign.state]}</span>{campaign.types.map((type) => <span key={type}>{type}</span>)}</div>
                <h3>{campaign.title}</h3>
                <p>{campaign.why}</p>
                {campaign.decks.map((deck) => <Deck key={deck.deck_id} deck={deck} />)}
                {campaign.held > 0 && <p className="studio-note">{`${plural(campaign.held, "observation")} waiting. You see ${campaign.held === 1 ? "it" : "them"} when the cards are done, so nothing sways your answers.`}</p>}
                {campaign.observations.map((item) => (
                  <Observation key={item.entry.id} item={item} busy={busy} onReply={(reply, words) => apply(replyToObservation(item.entry, reply, now(), words), item.entry)} />
                ))}
              </article>
            ))}
          </section>
          {lab.wave.length > 0 && (
            <section className="swlab-section" aria-label="Next wave">
              <h2>Next wave</h2>
              {lab.wave.map((idea) => <Idea key={idea.entry.id} idea={idea} />)}
            </section>
          )}
          <section className="swlab-section" aria-label="Ideas">
            <h2>Ideas from the bots</h2>
            {lab.ideas.length === 0 && <p className="studio-note">No new ideas right now.</p>}
            {lab.ideas.map((idea) => (
              <Idea key={idea.entry.id} idea={idea}>
                <div className="swlab-replies two" role="group" aria-label="Add this to the next wave?">
                  <button type="button" disabled={busy} onClick={() => apply(confirmMemory(idea.entry, now()), idea.entry)}>Add to the wave</button>
                  <button type="button" disabled={busy} onClick={() => apply(rejectMemory(idea.entry, now()), idea.entry)}>Skip</button>
                </div>
              </Idea>
            ))}
          </section>
          <section className="swlab-section" aria-label="Types of swipe">
            <h2>Types of swipe</h2>
            <ul className="swlab-types">{lab.types.map((type) => <li key={type.label} className={type.used ? "used" : undefined}>{type.label}{type.used ? " · used" : ""}</li>)}</ul>
          </section>
          {lab.otherDecks.length > 0 && (
            <section className="swlab-section" aria-label="Other decks">
              <h2>Other decks</h2>
              {lab.otherDecks.map((deck) => <article key={deck.deck_id} className="swlab-card"><Deck deck={deck} /></article>)}
            </section>
          )}
        </>
      )}
      {undo && <div className="swlab-undo" role="status"><span>Saved</span><button type="button" className="studio-quiet-btn" disabled={busy} onClick={() => void takeBack()}>Undo</button></div>}
    </div>
  );
}
