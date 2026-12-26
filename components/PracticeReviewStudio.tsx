"use client";
// Practice review in MogCraft Studio language (docs/design/reference/
// astra-studio): navy canvas, chart IS the page, amber eyebrow, huge title,
// decision/HIDDEN honesty, lettered anchors, hairline readouts, almost no
// paragraph text. Screenshot front door; Chris's uncued words first;
// note/picture/action as separate receipts. Local draft only — no upload.
import { useEffect, useMemo, useRef, useState } from "react";
import { lessonPicture } from "@/lib/teaching-chart";
import { ANCHORS, DEFAULT_DIALS, evaluateLesson, lessonPrice } from "@/lib/teaching-lesson";

type Decision = "wait" | "long" | "short" | "pass";
const DRAFT_KEY = "mogmine-studio-review-draft-v1";

// The specimen is the sweep & reclaim lesson's own (lib/teaching-lesson), drawn by the shared chart renderer.
const SIDE = "short", ANCHOR = "A";
const READ = evaluateLesson(SIDE, ANCHOR, DEFAULT_DIALS, false);
const ANCHOR_ROWS = ANCHORS.map((a) => {
  const { stop, risk } = evaluateLesson(SIDE, a.letter, DEFAULT_DIALS, false);
  return {
    letter: a.letter, name: a.name, chosen: a.letter === ANCHOR,
    detail: `${lessonPrice(SIDE, a.price).toFixed(2)} at ${a.eventTime} · known ${a.knownAt}`,
    stop: `Stop ${stop.toFixed(2)} / Risk ${risk.toFixed(2)} pt`,
  };
});

export function PracticeReviewStudio() {
  const [mobile, setMobile] = useState(false);
  const [words, setWords] = useState("");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [pictureName, setPictureName] = useState<string | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // The setup's name, side and plan stay hidden until the first words are saved, so they are yours and not an echo.
  const [shown, setShown] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 759px)");
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw) as { words?: string; decision?: Decision | null };
        if (draft.words) setWords(draft.words);
        if (draft.words?.trim()) setShown(true);
        if (draft.decision) setDecision(draft.decision);
      }
    } catch { /* draft is best-effort */ }
  }, []);

  const svg = useMemo(
    () => lessonPicture({ side: SIDE, anchorLetter: ANCHOR, dials: DEFAULT_DIALS, revealed: false, blind: !shown, width: mobile ? 400 : 1200, height: mobile ? 640 : 700 }),
    [shown, mobile],
  );

  const saveDraft = () => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ words, decision }));
      setSavedAt(new Date().toLocaleTimeString());
      if (words.trim()) setShown(true);
    } catch { setSavedAt(null); }
  };

  const onPicture = (file: File | undefined) => {
    if (!file) return;
    setPictureName(file.name);
    setPictureUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
  };

  const receipts = [
    { label: "Note", state: words.trim() ? (savedAt ? `draft saved ${savedAt}` : "written, not saved") : "empty" },
    { label: "Picture", state: pictureName ? `${pictureName} · on this device only` : "none chosen" },
    { label: "Action", state: decision ?? "not chosen yet" },
  ];

  return (
    <div className="studio-page studio-review">
      <header className="studio-masthead">
        <div>
          <p className="studio-eyebrow">MogCraft / Studio · Synthetic MES / 5 min</p>
          <h1>{shown ? "Sweep & reclaim / short?" : "What do you see?"}</h1>
        </div>
        <div className="studio-masthead-meta">
          <p className="studio-decision-tag">Decision / Hidden</p>
          <p>Your words first · local draft</p>
        </div>
      </header>

      <div className="studio-review-grid2">
      <article className="studio-article" aria-label="Chart and readouts">
      <section aria-label="Chart" className="studio-canvas">
        {pictureUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pictureUrl} alt={`Your screenshot: ${pictureName ?? "chosen picture"}`} className="studio-shot" />
        ) : (
          <div className="studio-chart" role="img" aria-label={shown ? "Made-up MES 5 minute chart: sweep and reclaim of PDH, with the stop, target and anchors" : "Made-up MES 5 minute chart with PDH, VWAP and volume"}
            dangerouslySetInnerHTML={{ __html: svg }} />
        )}
      </section>

      {!pictureUrl && !shown && <p className="studio-honesty">Made-up chart, not market data. Save your first words to see the setup and its levels.</p>}
      {!pictureUrl && shown && (
        <>
          <section className="studio-anchor-grid" aria-label="Anchor readouts">
            {ANCHOR_ROWS.map((a) => (
              <div key={a.letter} className={a.chosen ? "studio-anchor chosen" : "studio-anchor"}>
                <h2>{a.letter} {a.name}</h2>
                <p>{a.detail}</p>
                <p className="studio-anchor-stop">{a.stop}</p>
              </div>
            ))}
          </section>
          <p className="studio-dial">{READ.dialLine}</p>
          <p className="studio-diff">{READ.diffLine}</p>
          <ol className="studio-pipeline" aria-label="Find, measure, place, filter, replay, explain">
            {READ.chain.map(({ step: name, value }) => (
              <li key={name} className={name === "Place" ? "chosen" : undefined}>
                <strong>{name}</strong>
                <span>{value}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      </article>
      <aside className="studio-article studio-rail" aria-label="Your read and receipts">
      <section aria-label="Your read" className="studio-read">
        <label htmlFor="studio-words">Your words first</label>
        <textarea
          id="studio-words"
          value={words}
          onChange={(e) => setWords(e.target.value)}
          rows={3}
          placeholder="Terrain, obstacle, what would make you wait…"
        />
        <div className="studio-read-strip">
          <div className="studio-decisions" role="group" aria-label="Decision">
            {(["wait", "long", "short", "pass"] as Decision[]).map((d) => (
              <button key={d} type="button" aria-pressed={decision === d} onClick={() => setDecision(d)}>
                {d}
              </button>
            ))}
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPicture(e.target.files?.[0])} />
          <button type="button" className="studio-quiet-btn" onClick={() => fileRef.current?.click()}>
            {pictureName ? "Replace screenshot" : "Add screenshot"}
          </button>
          <button type="button" className="studio-save-btn" onClick={saveDraft} disabled={!words.trim() && !decision}>
            {shown || !words.trim() ? "Save local draft" : "Save and show the setup"}
          </button>
        </div>
      </section>

      <ul className="studio-receipts" aria-label="Capture receipts">
        {receipts.map((r) => (
          <li key={r.label}><span>{r.label}</span><span>{r.state}</span></li>
        ))}
      </ul>
      <p className="studio-honesty">Local draft only — nothing uploads; capture wiring is the next slice.</p>
      </aside>
      </div>
    </div>
  );
}
