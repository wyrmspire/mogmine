"use client";
// Teaching route v1 (chart-surfaces slice 4): sweep & reclaim lesson
// inside the app shell. Synthetic specimen at Chris's average scale
// (15 stop / 20 target), skill-chain chips with one explanation sheet,
// side + anchor dropdowns, dials with mono readouts, answer before
// reveal, SVG/JSON export. All numbers come from lib/teaching-lesson
// so picture, readouts and tests agree. Local state only.
// The chart itself is drawn by the shared renderer (lib/chart-svg)
// through lib/teaching-chart — the same drawer as the drill cards — so
// the lesson carries the site's chart grammar and indicator layers.
// (Nerd Out 4, finding 4-5: this component used to hand-draw its own
// chart and got none of that.)
import { useEffect, useMemo, useState } from "react";
import {
  ANCHORS,
  DEFAULT_DIALS,
  evaluateLesson,
  type AnchorLetter,
  type LessonDials,
  type LessonSide,
  type SkillStep,
} from "@/lib/teaching-lesson";
import type { Timeframe } from "@/lib/trades";
import {
  LESSON_VIEW_TIMEFRAMES,
  lessonCloseOnView,
  lessonSeparateComparison,
  type CloseComparison,
} from "@/lib/lesson-close-identity";
import { lessonPicture } from "@/lib/teaching-chart";

type Answer = "wait" | "long" | "short" | "pass";

export function TeachingLesson() {
  const [mobile, setMobile] = useState(false);
  const [side, setSide] = useState<LessonSide>("short");
  const [anchorLetter, setAnchorLetter] = useState<AnchorLetter>("A");
  const [dials, setDials] = useState<LessonDials>(DEFAULT_DIALS);
  const [step, setStep] = useState<SkillStep>("Place");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [words, setWords] = useState("");
  const [revealed, setRevealed] = useState(false);
  // Finding 4-4: switching the view never changes which close is being tested.
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const [comparison, setComparison] = useState<CloseComparison | null>(null);
  // Mobile is a design, not a shrink: phone geometry, no sideways scroll.
  const svg = useMemo(
    () => lessonPicture({ side, anchorLetter, dials, revealed, width: mobile ? 400 : 1200, height: mobile ? 640 : 700, timeframe }),
    [side, anchorLetter, dials, revealed, mobile, timeframe],
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 759px)");
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const read = useMemo(() => evaluateLesson(side, anchorLetter, dials, revealed), [side, anchorLetter, dials, revealed]);
  const closeView = useMemo(() => lessonCloseOnView(side, timeframe), [side, timeframe]);
  const sheet = read.chain.find((s) => s.step === step) ?? read.chain[2];

  const reset = (nextSide: LessonSide) => {
    setSide(nextSide);
    setAnswer(null);
    setRevealed(false);
    setComparison(null);
  };

  const download = (name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportSvg = () => {
    download(`sweep-reclaim-${side}-lesson.svg`, new Blob([svg], { type: "image/svg+xml" }));
  };
  const exportJson = () => {
    download(`sweep-reclaim-${side}-lesson.json`, new Blob([JSON.stringify({
      lesson: "sweep-reclaim", synthetic: true, side, anchor: anchorLetter, dials,
      answer, words, revealed,
      read: { level: read.level, ref: read.ref, stop: read.stop, risk: read.risk, target: read.target, obstacle: read.obstacle, obstacleR: Number(read.obstacleR.toFixed(2)), pass: read.pass },
    }, null, 2)], { type: "application/json" }));
  };

  const dial = (label: string, key: keyof LessonDials, min: number, max: number, stepSize: number, unit: string) => (
    <label className="teach-dial" key={key}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={stepSize} value={dials[key]} disabled={revealed}
        aria-label={label}
        onChange={(e) => setDials({ ...dials, [key]: Number(e.target.value) })} />
      <output>{key === "bufferTicks" ? dials[key] : dials[key].toFixed(2)} {unit}</output>
    </label>
  );

  return (
    <div className="studio-page teach-page">
      <header className="studio-masthead">
        <div>
          <p className="studio-eyebrow">MogCraft / Teaching · Synthetic MES / 5 min</p>
          <h1>Sweep &amp; reclaim / {side}</h1>
        </div>
        <div className="studio-masthead-meta">
          <p className="studio-decision-tag">Decision / {revealed ? "Revealed" : "Hidden"}</p>
          <p>Answer before reveal · 15 stop / 20 target specimen</p>
        </div>
      </header>

      <div className="studio-review-grid2">
        <article className="studio-article" aria-label="Lesson chart and readouts">
          <section aria-label="Chart" className="studio-canvas">
            <div className="scn-svg" role="img"
              aria-label={`Synthetic MES 5 minute teaching specimen drawn by the shared chart renderer: sweep and reclaim ${side}, ${read.levelLabel} level, anchors A B C, decision line, ${revealed ? "revealed future" : "hidden future"}, plan stop and first obstacle`}
              dangerouslySetInnerHTML={{ __html: svg }} />
            <p className="studio-honesty">{side === "short" ? "PDL 5942.00" : "PDH 6042.00"} is off the picture.</p>
            <p className="teach-close-identity" aria-live="polite" data-shows-original={closeView.shown ? "yes" : "no"}>{closeView.note}</p>
            {comparison && comparison.view === timeframe && (
              <p className="teach-close-comparison" aria-live="polite">{comparison.note}</p>
            )}
            {timeframe !== "5m" && !(comparison && comparison.view === timeframe) && (
              <button type="button" className="studio-quiet-btn" onClick={() => setComparison(lessonSeparateComparison(side, timeframe))}>
                Judge this {timeframe} view&apos;s own close instead (separate comparison)
              </button>
            )}
          </section>
          <section className="studio-anchor-grid" aria-label="Anchor readouts">
            {ANCHORS.map((a) => {
              const r = evaluateLesson(side, a.letter, dials, revealed);
              return (
                <div key={a.letter} className={a.letter === anchorLetter ? "studio-anchor chosen" : "studio-anchor"}>
                  <h2>{a.letter} {a.name}</h2>
                  <p>{r.anchorPrice.toFixed(2)} at {a.eventTime} · known {a.knownAt}</p>
                  <p className="studio-anchor-stop">Stop {r.stop.toFixed(2)} / Risk {r.risk.toFixed(2)} pt</p>
                </div>
              );
            })}
          </section>
          <p className="studio-dial">{read.dialLine}</p>
          <p className="studio-diff">{read.diffLine}</p>
          <ol className="studio-pipeline teach-chain" aria-label="Find, measure, place, filter, replay, explain">
            {read.chain.map((s) => (
              <li key={s.step} className={s.step === step ? "chosen" : undefined}>
                <button type="button" aria-pressed={s.step === step} onClick={() => setStep(s.step)}>
                  <strong>{s.step}</strong>
                  <span>{s.value}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="teach-sheet" aria-live="polite">{sheet.sheet}</p>
        </article>

        <aside className="studio-article studio-rail" aria-label="Lesson controls and your answer">
          <section className="teach-controls" aria-label="Lesson controls">
            <label>
              <span>Side</span>
              <select value={side} onChange={(e) => reset(e.target.value as LessonSide)} aria-label="Side">
                <option value="short">Prior high short</option>
                <option value="long">Prior low long</option>
              </select>
            </label>
            <label>
              <span>View timeframe</span>
              <select value={timeframe} onChange={(e) => { setTimeframe(e.target.value as Timeframe); setComparison(null); }} aria-label="View timeframe">
                {LESSON_VIEW_TIMEFRAMES.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
              </select>
            </label>
            <label>
              <span>Stop anchor</span>
              <select value={anchorLetter} disabled={revealed} onChange={(e) => setAnchorLetter(e.target.value as AnchorLetter)} aria-label="Stop anchor">
                {ANCHORS.map((a) => <option key={a.letter} value={a.letter}>{a.letter} — {a.name}</option>)}
              </select>
            </label>
            {dial("Reclaim minimum", "reclaimMin", 0, 8, 0.25, "pt")}
            {dial("Distance cap", "distanceCap", 1, 16, 0.25, "pt")}
            {dial("Buffer", "bufferTicks", 0, 12, 1, "ticks")}
          </section>

          <section className="studio-read" aria-label="Your answer">
            <label htmlFor="teach-words">Your answer first</label>
            <textarea id="teach-words" value={words} rows={3} disabled={revealed}
              onChange={(e) => setWords(e.target.value)}
              placeholder="Which anchor invalidates your premise…" />
            <div className="studio-decisions" role="group" aria-label="Answer">
              {(["wait", "long", "short", "pass"] as Answer[]).map((a) => (
                <button key={a} type="button" aria-pressed={answer === a} disabled={revealed} onClick={() => setAnswer(a)}>{a}</button>
              ))}
            </div>
            <button type="button" className="studio-save-btn" disabled={!answer || revealed}
              onClick={() => { setRevealed(true); setStep("Replay"); }}>
              {revealed ? "Outcome revealed" : answer ? "Reveal outcome" : "Choose an answer to reveal"}
            </button>
            {revealed && (
              <p className="teach-outcome">
                Synthetic future: first obstacle {read.obstacle.toFixed(2)} ({read.obstacleR.toFixed(2)}R) reached first,
                a bounce, then target {read.target.toFixed(2)}. Your answer was “{answer}” — locked as written at reveal — judge that, not the outcome. Switch side to run the mirror.
              </p>
            )}
          </section>

          <section className="teach-export" aria-label="Export lesson">
            <button type="button" className="studio-quiet-btn" onClick={exportSvg}>Export SVG</button>
            <button type="button" className="studio-quiet-btn" onClick={exportJson}>Export JSON</button>
          </section>
          <p className="studio-honesty">Synthetic teaching specimen — not market data, not a trade. Nothing leaves this device.</p>
        </aside>
      </div>
    </div>
  );
}
