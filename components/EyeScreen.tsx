"use client";
// EYE (docs/47): the judgment journal. The queue holds questions agents
// submitted through /api/v1/eye; Chris answers here (choice and/or
// suggestion, his explanation, and whether he answered on his own or with
// help), and the answer is appended — a re-answer is a new revision,
// never an edit. The What-changed board merges the change notices agents
// post with the revisions they record against items, so what he said and
// what the software did about it live in one place.
// Storage is the prepared docs/47 migration under the signed-in owner's
// RLS. Until it is applied the tables do not exist and this says so
// plainly (honest badge, fail closed) instead of an empty queue.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  EYE_BUILTIN_CHOICES, EYE_CATEGORIES, EYE_CATEGORY_LABELS, eyeAnswerRow, parseEyeAnswerInput,
} from "@/lib/eye/model";
import type { EyeArtifactImage, EyeAssistance, EyeCategory } from "@/lib/eye/model";
import {
  eyeFeedEntries, eyeSwipeChoice, eyeSwipeDirection, foldEyeChanges, foldEyeItems, groupEyeSlideshows, pictureVerdictViewable, sortEyeQueue, unseenCount,
} from "@/lib/eye/view";
import { EYE_SWIPE_IGNORE_SELECTOR, eyeSwipeHold } from "@/lib/eye/swipe";
import type { EyeChangeView, EyeImageResolution, EyeItemView } from "@/lib/eye/view";

type State =
  | { kind: "loading" }
  | { kind: "unavailable"; message: string }
  | { kind: "ready"; items: EyeItemView[]; changes: EyeChangeView[]; userId: string };

interface Draft {
  choice: string | null;
  freeText: string;
  explanation: string;
  /** Null until Chris taps a control: no silent "independent" default.
   *  Untouched at submit time stores "unknown", never "independent". */
  assistance: EyeAssistance | null;
  /** Picture-verdict slice: the note step starts collapsed and opens only
   *  after a pick, behind an explicit toggle. */
  noteOpen: boolean;
  saving: boolean;
  error: string | null;
}

const emptyDraft = (): Draft => ({
  choice: null, freeText: "", explanation: "", assistance: null, noteOpen: false, saving: false, error: null,
});

const clock = (iso: string) => new Date(iso).toLocaleString("en-US", {
  timeZone: "America/Chicago", weekday: "short", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit",
});

const ITEM_COLUMNS = "id,agent,category,priority,question,detail,options,artifact,status,seen_at,answered_at,created_at";

/** One stored specimen picture: resolves a fresh signed URL at view time (the
 *  AttachmentThumb pattern — signed URLs live minutes, so the artifact stores
 *  only the bucket path). A picture that cannot be resolved says so plainly:
 *  an unavailable picture is its own result, never a silent blank. */
function EyeArtifactImageView({ image, onResolution, hideCaption }: {
  image: EyeArtifactImage;
  /** Picture-verdict slice: inside the teaching frame the picture speaks for
   *  itself; the stored filename-style caption is provenance, not a caption. */
  hideCaption?: boolean;
  /** Reports this picture's view-time resolution up to the card, which gates
   *  the verdict options on it (corrected picture rule, lib/eye/view). */
  onResolution?: (key: string, resolution: EyeImageResolution) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { attachmentDisplayUrl, getBrowserAttachmentBackend } = await import("@/lib/plan-attachments-client");
        const backend = await getBrowserAttachmentBackend();
        const url = backend
          ? await attachmentDisplayUrl(backend, { storage_path: image.storagePath, local_data_url: null })
          : null;
        if (!alive) return;
        // A resolved URL is not yet a viewable picture: the verdict gate
        // flips to viewable only when the <img> itself loads (onLoad below);
        // a URL that cannot be minted at all has already failed.
        if (url) setSrc(url); else { setFailed(true); onResolution?.(image.storagePath, "failed"); }
      } catch {
        if (alive) { setFailed(true); onResolution?.(image.storagePath, "failed"); }
      }
    })();
    return () => { alive = false; };
    // onResolution is a stable screen-level setter wrapper; storagePath is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.storagePath]);
  if (failed) return <p className="eye-artifact-missing">This picture isn’t viewable yet.</p>;
  if (!src) return <p className="eye-artifact-missing">Loading picture…</p>;
  return (
    <figure className="eye-artifact-image">
      {/* eslint-disable-next-line @next/next/no-img-element -- signed attachment URL resolved at view time; next/image needs per-host config. */}
      <img src={src} alt={image.label}
        onLoad={() => onResolution?.(image.storagePath, "viewable")}
        onError={() => { setFailed(true); onResolution?.(image.storagePath, "failed"); }} />
      {!hideCaption && <figcaption>{image.label}</figcaption>}
    </figure>
  );
}

export function EyeScreen() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [tab, setTab] = useState<"queue" | "changes">("queue");
  const [category, setCategory] = useState<EyeCategory | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  /** Slideshow mode (MogSort ux/2026-12-22-slideshow-surface-define.md): a
   *  deck of picture items sharing an id prefix, one slide at a time. The
   *  slide shown is the ordinary EYE card, opened — same picture, same
   *  answer draft, same append-only save path; only presentation differs. */
  const [deck, setDeck] = useState<{ setId: string; index: number } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  /** Per-picture view-time resolution (keyed by storagePath / imageUrl),
   *  reported by the image views; the verdict gate reads it via
   *  pictureVerdictViewable so an attached-but-unloadable picture withholds
   *  verdicts exactly like a missing one. */
  const [imageResolutions, setImageResolutions] = useState<Record<string, EyeImageResolution>>({});
  const reportResolution = useCallback((key: string, resolution: EyeImageResolution) => {
    setImageResolutions((prev) => (prev[key] === resolution ? prev : { ...prev, [key]: resolution }));
  }, []);

  /** Swipe tracking ref. Declared here, with the other hooks and before
   *  any conditional return, so every render calls the same hooks in the
   *  same order. (Regression: PR #414 declared it after the loading /
   *  unavailable returns; the loading -> ready transition then called one
   *  more hook than the previous render and React crashed /eye on load.) */
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  /** Items with an answer being saved. A ref, not draft state, so a second
   *  tap or swipe in the same instant sees it before React re-renders. */
  const savingIds = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const db = getBrowserSupabaseClient();
      const session = await db.auth.getSession();
      const userId = session.data.session?.user.id;
      if (!userId) {
        setState({ kind: "unavailable", message: "Eye needs your signed-in session — sign in and the queue loads under your own access." });
        return;
      }
      const [items, changes] = await Promise.all([
        db.from("mogmine_eye_items").select(ITEM_COLUMNS).order("created_at", { ascending: false }).limit(100),
        db.from("mogmine_eye_changes").select("id,agent,title,body,ref_kind,ref,eye_item_id,created_at")
          .order("created_at", { ascending: false }).limit(100),
      ]);
      if (items.error ?? changes.error) {
        setState({ kind: "unavailable", message: "Eye storage isn't live yet — the prepared migration (docs/47) hasn't been applied, so the queue can't be listed here." });
        return;
      }
      // History is fetched per item, latest revision first, one row past
      // the cap: the genuinely latest answer is always in the window, and
      // anything beyond it is flagged on the item instead of dropped
      // silently (a global oldest-first window could hide a correction).
      const itemRows = Array.isArray(items.data) ? items.data : [];
      const answers: unknown[] = [];
      const revisions: unknown[] = [];
      const coverage = new Map<string, { answersTruncated: boolean; revisionsTruncated: boolean }>();
      const histories = await Promise.all(itemRows.map(async (row) => {
        const itemId = (row as { id?: unknown }).id;
        if (typeof itemId !== "string") return null;
        const [a, r] = await Promise.all([
          db.from("mogmine_eye_answers").select("item_id,revision,choice,free_text,explanation,assistance,created_at")
            .eq("item_id", itemId).order("revision", { ascending: false }).limit(201),
          db.from("mogmine_eye_revisions").select("item_id,revision,agent,body,ref,created_at")
            .eq("item_id", itemId).order("revision", { ascending: false }).limit(201),
        ]);
        return { itemId, a, r };
      }));
      for (const history of histories) {
        if (!history) continue;
        if (history.a.error ?? history.r.error) {
          setState({ kind: "unavailable", message: "Eye storage isn't live yet — the prepared migration (docs/47) hasn't been applied, so the queue can't be listed here." });
          return;
        }
        const aRows = Array.isArray(history.a.data) ? history.a.data : [];
        const rRows = Array.isArray(history.r.data) ? history.r.data : [];
        answers.push(...aRows.slice(0, 200));
        revisions.push(...rRows.slice(0, 200));
        coverage.set(history.itemId, {
          answersTruncated: aRows.length > 200,
          revisionsTruncated: rRows.length > 200,
        });
      }
      const foldedItems = foldEyeItems(items.data, answers, revisions, coverage);
      const foldedChanges = foldEyeChanges(changes.data);
      if (!foldedItems || !foldedChanges) {
        setState({ kind: "unavailable", message: "A stored eye row is malformed, so the queue is hidden rather than guessed at." });
        return;
      }
      setState({ kind: "ready", items: foldedItems, changes: foldedChanges, userId });
    } catch {
      setState({ kind: "unavailable", message: "Eye storage isn't reachable from this session." });
    }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue loads once after mount from his session.
  useEffect(() => { void load(); }, [load]);

  const markSeen = useCallback(async (item: EyeItemView) => {
    if (item.seenAt !== null || state.kind !== "ready") return;
    const at = new Date().toISOString();
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const db = getBrowserSupabaseClient();
      const { error } = await db.from("mogmine_eye_items").update({ seen_at: at }).eq("id", item.id);
      if (!error) {
        setState((s) => (s.kind === "ready"
          ? { ...s, items: s.items.map((i) => (i.id === item.id ? { ...i, seenAt: at } : i)) }
          : s));
      }
    } catch { /* the marker stays on; nothing is hidden by a failed write */ }
  }, [state.kind]);

  const toggle = (item: EyeItemView) => {
    if (openId === item.id) {
      setOpenId(null);
      return;
    }
    setOpenId(item.id);
    void markSeen(item);
  };

  const draftFor = (item: EyeItemView): Draft => drafts[item.id] ?? emptyDraft();
  const setDraft = (id: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? emptyDraft()), ...patch } }));

  const answer = async (item: EyeItemView, overrideChoice?: string): Promise<boolean> => {
    if (state.kind !== "ready" || savingIds.current.has(item.id)) return false;
    const draft = draftFor(item);
    const parsed = parseEyeAnswerInput(overrideChoice !== undefined
      ? { choice: overrideChoice, freeText: null, explanation: null, assistance: "unknown" }
      : {
          choice: draft.choice,
          freeText: draft.freeText.trim() ? draft.freeText : null,
          explanation: draft.explanation.trim() ? draft.explanation : null,
          assistance: draft.assistance ?? "unknown",
        });
    if (!parsed.ok) {
      setDraft(item.id, { error: parsed.errors.join("; ") });
      return false;
    }
    savingIds.current.add(item.id);
    setDraft(item.id, { saving: true, error: null });
    try {
      const { getBrowserSupabaseClient } = await import("@/lib/persistence/supabase-client");
      const db = getBrowserSupabaseClient();
      // The store allocates the revision number: read the item's true
      // latest revision and insert latest+1, retrying on a primary-key
      // collision — never a number computed from a possibly truncated
      // visible count, which could refuse the correction itself.
      let saved = false;
      for (let attempt = 0; attempt < 5 && !saved; attempt += 1) {
        const latest = await db.from("mogmine_eye_answers").select("revision")
          .eq("item_id", item.id).order("revision", { ascending: false }).limit(1);
        if (latest.error) throw new Error(latest.error.message);
        const rows = Array.isArray(latest.data) ? latest.data : [];
        const first = rows[0] as { revision?: unknown } | undefined;
        const next = (typeof first?.revision === "number" ? first.revision : 0) + 1;
        const inserted = await db.from("mogmine_eye_answers")
          .insert(eyeAnswerRow(state.userId, item.id, next, parsed.value));
        if (!inserted.error) {
          saved = true;
        } else if ((inserted.error as { code?: string }).code !== "23505") {
          throw new Error(inserted.error.message);
        }
      }
      if (!saved) {
        setDraft(item.id, {
          saving: false,
          error: "A newer answer landed first, so this one didn't save. The queue is reloading — check the latest answer before recording yours. Your draft text is still here.",
        });
        await load();
        return false;
      }
      const at = new Date().toISOString();
      const updated = await db.from("mogmine_eye_items")
        .update({ status: "answered", answered_at: at, seen_at: item.seenAt ?? at }).eq("id", item.id);
      if (updated.error) throw new Error(updated.error.message);
      setDrafts((d) => {
        const current = d[item.id];
        // Words typed while the answer was saving are not in it: keep them.
        if (current && (current.freeText !== draft.freeText || current.explanation !== draft.explanation)) {
          return { ...d, [item.id]: { ...current, saving: false } };
        }
        const next = { ...d };
        delete next[item.id];
        return next;
      });
      await load();
      return true;
    } catch {
      setDraft(item.id, { saving: false, error: "That answer didn't save. Check the connection and try again — nothing was recorded." });
      return false;
    } finally {
      savingIds.current.delete(item.id);
    }
  };

  if (state.kind === "loading") {
    return (
      <div className="studio-page eye-page">
        <header className="studio-hero">
          <p className="studio-eyebrow">Eye · judgment journal</p>
          <h1>Eye</h1>
          <p className="muted">Loading the queue…</p>
        </header>
      </div>
    );
  }
  if (state.kind === "unavailable") {
    return (
      <div className="studio-page eye-page">
        <header className="studio-hero">
          <p className="studio-eyebrow">Eye · judgment journal</p>
          <h1>Eye</h1>
          <p className="muted">
            Agents submit questions here, you answer, and they read your answers back.
            MogMine journals your trades; Eye journals your judgment.
          </p>
        </header>
        <p className="muted studio-note">{state.message}</p>
      </div>
    );
  }

  const unseen = unseenCount(state.items);
  const awaiting = sortEyeQueue(state.items).filter((i) => i.status === "awaiting");
  const answered = sortEyeQueue(state.items).filter((i) => i.status === "answered");
  const feed = eyeFeedEntries(state.items, state.changes);
  const visibleAwaiting = category === "all" ? awaiting : awaiting.filter((i) => i.category === category);
  const decks = groupEyeSlideshows(
    sortEyeQueue(state.items).filter((i) => category === "all" || i.category === category),
  );
  const activeDeck = deck ? decks.find((d) => d.setId === deck.setId) ?? null : null;
  const activeIndex = activeDeck ? Math.min(deck!.index, activeDeck.slides.length - 1) : 0;
  const activeSlide = activeDeck ? activeDeck.slides[activeIndex] : null;

  const showSlide = (setId: string, slides: EyeItemView[], index: number) => {
    const slide = slides[index];
    if (!slide) return;
    setDeck({ setId, index });
    setOpenId(slide.id);
    window.scrollTo({ top: 0 });
    void markSeen(slide);
  };
  const openDeck = (d: (typeof decks)[number]) => {
    const firstWaiting = d.slides.findIndex((s) => s.status === "awaiting");
    showSlide(d.setId, d.slides, firstWaiting >= 0 ? firstWaiting : 0);
  };

  /** Swipe-as-answer (Chris, 2026-12-22 19:16 CT): in a deck a swipe is a
   *  verdict, not navigation — right answers yes, left answers no, through
   *  the same save path as the buttons, then the deck moves on. A slide
   *  whose picture isn't viewable, or whose options don't name a yes/no,
   *  ignores swipes; the buttons stay the way to answer it. A swipe also
   *  never answers over typed words, while zoomed in, or during a save. */
  const swipeAnswer = async (direction: "left" | "right") => {
    if (!activeDeck || !activeSlide) return;
    if (activeSlide.category === "picture_verdict"
      && !pictureVerdictViewable(activeSlide.artifact, imageResolutions)) return;
    const choice = eyeSwipeChoice(activeSlide, direction);
    if (!choice) return;
    const draft = draftFor(activeSlide);
    const hold = eyeSwipeHold({
      saving: savingIds.current.has(activeSlide.id),
      freeText: draft.freeText,
      explanation: draft.explanation,
      zoom: window.visualViewport?.scale ?? 1,
    });
    if (hold === "typed") {
      setDraft(activeSlide.id, { error: "Not saved: a swipe can't keep the words you typed. Pick an option and use the button below." });
    }
    if (hold) return;
    const saved = await answer(activeSlide, choice);
    if (saved && activeIndex < activeDeck.slides.length - 1) {
      showSlide(activeDeck.setId, activeDeck.slides, activeIndex + 1);
    }
  };

  const openItem = (id: string) => {
    const item = state.items.find((i) => i.id === id);
    setTab("queue");
    setCategory("all");
    setOpenId(id);
    if (item) void markSeen(item);
  };

  const card = (item: EyeItemView) => {
    const open = openId === item.id;
    const draft = draftFor(item);
    // Corrected EYE picture rule (MogSort ux/2026-12-18-eye-picture-regression.md
    // rule 3): a picture_verdict item whose picture is not actually viewable is
    // not judgeable — attached is not enough: a stored picture that failed to
    // resolve or load, or is still loading, withholds the verdict options
    // exactly like a missing one; only the built-in picture answer paths
    // remain available.
    const pictureMissing = item.category === "picture_verdict"
      && !pictureVerdictViewable(item.artifact, imageResolutions);
    const isPicture = item.category === "picture_verdict";
    return (
      <section key={item.id} className="eye-card">
        <button type="button" className="eye-card-head" onClick={() => toggle(item)} aria-expanded={open}>
          <span className="eye-question">{item.question}</span>
          {isPicture ? (
            <span className="eye-meta">
              {item.seenAt === null && <span className="eye-new">New</span>}
              <span>{item.status === "awaiting" ? "Waiting for your verdict" : `Answered · ${item.answeredAt ? clock(item.answeredAt) : ""}`}</span>
            </span>
          ) : (
            <span className="eye-meta">
              <span>{item.agent}</span>
              <span>{item.categoryLabel}</span>
              <span className={item.priority === "blocking" ? "eye-priority eye-priority-blocking" : "eye-priority"}>
                {item.priority === "blocking" ? "Blocking" : item.priority === "whenever" ? "Whenever" : "Normal"}
              </span>
              {item.seenAt === null && <span className="eye-new">New</span>}
              <span>{item.status === "awaiting" ? `Waiting · ${clock(item.createdAt)}` : `Answered · ${item.answeredAt ? clock(item.answeredAt) : ""}`}</span>
            </span>
          )}
        </button>
        {open && (
          <>
            {!isPicture && item.detail && <p className="eye-detail">{item.detail}</p>}
            {item.artifact && (
              <div className={isPicture ? "eye-teach-frame" : "eye-artifact"}>
                {item.artifact.images && item.artifact.images.length > 0
                  ? <>
                      {item.artifact.images.map((image) => (
                        <EyeArtifactImageView key={image.storagePath} image={image} onResolution={reportResolution} hideCaption={isPicture} />
                      ))}
                      {!isPicture && <>
                        <span className="eye-artifact-kind">{item.artifact.kind}</span>
                        <span className="eye-artifact-label">{item.artifact.label ?? item.artifact.ref}</span>
                        {item.artifact.label && <span className="eye-artifact-ref">{item.artifact.ref}</span>}
                      </>}
                    </>
                  : item.artifact.imageUrl
                    ? <>
                        {/* eslint-disable-next-line @next/next/no-img-element -- artifact URLs are arbitrary agent-supplied references; next/image needs per-host config. */}
                        <img src={item.artifact.imageUrl} alt={item.artifact.label ?? item.artifact.kind}
                          onLoad={() => reportResolution(item.artifact!.imageUrl!, "viewable")}
                          onError={() => reportResolution(item.artifact!.imageUrl!, "failed")} />
                      </>
                    : isPicture
                      ? <p className="eye-artifact-missing">This picture isn’t viewable yet.</p>
                      : <>
                        <span className="eye-artifact-kind">{item.artifact.kind}</span>
                        <span className="eye-artifact-label">{item.artifact.label ?? item.artifact.ref}</span>
                        {item.artifact.label && <span className="eye-artifact-ref">{item.artifact.ref}</span>}
                      </>}
              </div>
            )}
            {isPicture && <p className="eye-teach-caption">{item.question}</p>}
            {isPicture && item.detail && <p className="eye-detail">{item.detail}</p>}
            {pictureMissing && (
              <p className="eye-artifact-missing">
                The picture for this verdict isn’t viewable yet, so the verdict options are
                withheld — “Picture unavailable” below records that honestly instead of a
                verdict on a picture you couldn’t see.
              </p>
            )}
            {item.answer && (
              <div className="eye-answer">
                <strong>{item.answer.choiceLabel ?? "Your suggestion"}</strong>
                {item.answer.freeText && <p>{item.answer.freeText}</p>}
                {item.answer.explanation && <p>{item.answer.explanation}</p>}
                <span className="eye-answer-meta">
                  {item.answer.assistance === "assisted" ? "Answered with help" : "Answered on your own"}
                  {" · "}{clock(item.answer.createdAt)}
                  {item.answerCount > 1 ? ` · answer ${item.answer.revision} of ${item.answerCount}` : ""}
                </span>
              </div>
            )}
            {item.answer && (
              <p className="muted studio-note">
                To change your call, answer again — the new answer is recorded beside the old one, never over it.
              </p>
            )}
            {isPicture ? (
              <div className="eye-verdicts" role="group" aria-label="Your verdict">
                {!pictureMissing && item.options.map((option) => (
                  <button key={option.id} type="button" className="eye-verdict"
                    aria-pressed={draft.choice === option.id}
                    onClick={() => setDraft(item.id, { choice: option.id })}>
                    {option.label}
                    {option.detail && <small>{option.detail}</small>}
                  </button>
                ))}
                <div className="eye-verdicts-builtin">
                  <span className="eye-verdicts-builtin-label">If you can’t judge this picture:</span>
                  {EYE_BUILTIN_CHOICES.map((option) => (
                    <button key={option.id} type="button" className="eye-verdict eye-verdict-builtin"
                      aria-pressed={draft.choice === option.id}
                      onClick={() => setDraft(item.id, { choice: option.id })}>
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (item.options.length > 0 || item.category === "picture_verdict") && (
              <fieldset className="eye-options">
                {!pictureMissing && item.options.map((option) => (
                  <label key={option.id} className="eye-option">
                    <input
                      type="radio" name={`eye-${item.id}`} value={option.id}
                      checked={draft.choice === option.id}
                      onChange={() => setDraft(item.id, { choice: option.id })}
                    />
                    <span>{option.label}{option.detail && <small>{option.detail}</small>}</span>
                  </label>
                ))}
                {item.category === "picture_verdict" && EYE_BUILTIN_CHOICES.map((option) => (
                  <label key={option.id} className="eye-option">
                    <input
                      type="radio" name={`eye-${item.id}`} value={option.id}
                      checked={draft.choice === option.id}
                      onChange={() => setDraft(item.id, { choice: option.id })}
                    />
                    <span>{option.label}<small>Built in — always here for picture verdicts, separate from the verdicts above.</small></span>
                  </label>
                ))}
              </fieldset>
            )}
            {isPicture && !draft.noteOpen && (
              draft.choice
                ? <button type="button" className="eye-note-toggle" onClick={() => setDraft(item.id, { noteOpen: true })}>
                    Add a note (optional)
                  </button>
                : <p className="eye-note-hint">Pick a verdict above — you can add a note after.</p>
            )}
            {(!isPicture || draft.noteOpen) && (<>
            <label className="eye-field">
              {item.answer ? "New suggestion" : "Your suggestion"}
              <textarea
                value={draft.freeText}
                onChange={(e) => setDraft(item.id, { freeText: e.target.value })}
                placeholder="In your own words — this is the part agents learn from"
              />
            </label>
            <label className="eye-field">
              {item.answer ? "Why the change" : "Why — your thinking"}
              <textarea
                value={draft.explanation}
                onChange={(e) => setDraft(item.id, { explanation: e.target.value })}
                placeholder="What you see that the options don't say"
              />
            </label>
            <div className="eye-assist" role="group" aria-label="Did you answer on your own or with help?">
              <button type="button" aria-pressed={draft.assistance === "independent"}
                onClick={() => setDraft(item.id, { assistance: "independent" })}>On my own</button>
              <button type="button" aria-pressed={draft.assistance === "assisted"}
                onClick={() => setDraft(item.id, { assistance: "assisted" })}>With help</button>
              <button type="button" aria-pressed={draft.assistance === "unknown"}
                onClick={() => setDraft(item.id, { assistance: "unknown" })}>Didn’t track it</button>
            </div>
            </>)}
            {draft.error && <p className="eye-error">{draft.error}</p>}
            <button type="button" className="eye-submit" disabled={draft.saving} onClick={() => void answer(item)}>
              {draft.saving ? "Saving…" : item.answer ? "Record a new answer" : "Answer"}
            </button>
            {item.revisions.length > 0 && (
              <div className="eye-revisions">
                <h2 className="studio-h2">What the agent did about it</h2>
                {item.revisions.map((revision) => (
                  <div key={revision.revision} className="eye-revision">
                    <span className="eye-meta">
                      <span>{revision.agent}</span><span>{clock(revision.createdAt)}</span>
                      {revision.ref && <span className="eye-ref">{revision.ref}</span>}
                    </span>
                    <p>{revision.body}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    );
  };

  // With a picture set open, the picture is the page: the header, tabs and
  // filters come back with "Back to the list".
  const judging = tab === "queue" && activeDeck !== null;

  return (
    <div className="studio-page eye-page">
      {!judging && <header className="studio-hero">
        <p className="studio-eyebrow">Eye · judgment journal</p>
        <h1>Eye</h1>
        <p className="muted">
          Agents ask, you answer, they build from your answers — and post back what changed.
          MogMine journals your trades; Eye journals your judgment.
        </p>
        <p className="studio-count" aria-live="polite">
          {unseen > 0 ? `${unseen} new · ${awaiting.length} awaiting judgment` : `${awaiting.length} awaiting judgment`}
        </p>
      </header>}
      {!judging && <div className="eye-tabs" role="tablist" aria-label="Eye sections">
        <button type="button" role="tab" className="eye-tab" aria-selected={tab === "queue"} onClick={() => setTab("queue")}>
          Awaiting judgment{unseen > 0 && <span className="eye-tab-count">{` · ${unseen} new`}</span>}
        </button>
        <button type="button" role="tab" className="eye-tab" aria-selected={tab === "changes"} onClick={() => setTab("changes")}>
          What changed
        </button>
      </div>}
      {tab === "queue" ? (
        <>
          {!judging && <div className="eye-chips" role="group" aria-label="Filter by kind">
            <button type="button" className="eye-chip" aria-pressed={category === "all"} onClick={() => setCategory("all")}>
              All kinds
            </button>
            {EYE_CATEGORIES.filter((c) => state.items.some((i) => i.category === c)).map((c) => (
              <button key={c} type="button" className="eye-chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
                {EYE_CATEGORY_LABELS[c]}
              </button>
            ))}
          </div>}
          {activeDeck && activeSlide ? (
            <div className="eye-deck"
              onTouchStart={(ev) => {
                const t = ev.changedTouches[0];
                const onControl = ev.target instanceof Element && ev.target.closest(EYE_SWIPE_IGNORE_SELECTOR) !== null;
                // A second finger makes it a pinch, which cancels the swipe.
                touchStart.current = t && ev.touches.length === 1 && !onControl ? { x: t.clientX, y: t.clientY } : null;
              }}
              onTouchCancel={() => { touchStart.current = null; }}
              onTouchEnd={(ev) => {
                const start = touchStart.current;
                touchStart.current = null;
                const t = ev.changedTouches[0];
                if (!start || !t) return;
                const direction = eyeSwipeDirection(t.clientX - start.x, t.clientY - start.y);
                if (direction) void swipeAnswer(direction);
              }}>
              <h1 className="visually-hidden">Eye: {activeDeck.title}</h1>
              <div className="eye-deck-nav">
                <button type="button" className="eye-chip" onClick={() => setDeck(null)}>
                  Back to the list
                </button>
                <span className="eye-deck-progress" aria-live="polite">
                  {`${activeIndex + 1} of ${activeDeck.slides.length}`}
                  {activeDeck.awaitingCount > 0 ? ` · ${activeDeck.awaitingCount} waiting` : " · all answered"}
                </span>
                <button type="button" className="eye-chip" aria-label="Previous picture" disabled={activeIndex === 0}
                  onClick={() => showSlide(activeDeck.setId, activeDeck.slides, activeIndex - 1)}>
                  ‹
                </button>
                <button type="button" className="eye-chip" aria-label="Next picture" disabled={activeIndex === activeDeck.slides.length - 1}
                  onClick={() => showSlide(activeDeck.setId, activeDeck.slides, activeIndex + 1)}>
                  ›
                </button>
              </div>
              {/* Shown here too: the one by the button is off-screen while he looks at the picture. */}
              {draftFor(activeSlide).error && <p className="eye-error" role="alert">{draftFor(activeSlide).error}</p>}
              {card(activeSlide)}
              <p className="muted studio-note">
                Swipe the picture right for yes, left for no — your swipe is your answer. If you type a note, use the button instead.
              </p>
            </div>
          ) : (
            <>
              {decks.length > 0 && (
                <div className="eye-decks">
                  <h2 className="studio-h2">Picture sets — one at a time</h2>
                  {decks.map((d) => (
                    <button key={d.setId} type="button" className="eye-deck-open" onClick={() => openDeck(d)}>
                      <span className="eye-question">{d.title}</span>
                      <span className="eye-meta">
                        <span>{`${d.slides.length} pictures`}</span>
                        <span>{d.awaitingCount > 0 ? `${d.awaitingCount} still waiting` : "All answered"}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {visibleAwaiting.length === 0 && answered.length === 0 && (
            <p className="muted studio-note">Nothing is waiting on you. When an agent needs your call, it lands here.</p>
          )}
          {visibleAwaiting.map(card)}
          {answered.length > 0 && (
            <>
              <h2 className="studio-h2">Answered</h2>
              {answered.map(card)}
            </>
          )}
            </>
          )}
        </>
      ) : (
        <div className="eye-feed">
          {feed.length === 0 && (
            <p className="muted studio-note">
              Nothing posted yet. When the software changes, the agent who changed it posts a notice here —
              and when a change came from one of your answers, it links back to that answer.
            </p>
          )}
          {feed.map((entry) => (
            <article key={entry.key} className="eye-feed-entry">
              <strong>{entry.title}</strong>
              <span className="eye-meta">
                <span>{entry.agent}</span>
                <span>{entry.kind === "revision" ? "Agent follow-up" : "Change notice"}</span>
                <span>{clock(entry.createdAt)}</span>
                {entry.refLabel && <span className="eye-ref">{entry.refLabel}</span>}
              </span>
              {entry.body && <p>{entry.body}</p>}
              {entry.eyeItemId && entry.eyeQuestion && (
                <button type="button" className="eye-feed-link" onClick={() => openItem(entry.eyeItemId as string)}>
                  From your answer to: {entry.eyeQuestion}
                </button>
              )}
            </article>
          ))}
        </div>
      )}
      <p className="muted studio-note">
        Agents submit questions and change notices through the agent API and read your answers back the same way.
        Nothing here sends email or push — the board is the notice.
      </p>
    </div>
  );
}
