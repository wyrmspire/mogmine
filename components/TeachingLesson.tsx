"use client";
// Teaching route v1 (chart-surfaces slice 4): sweep & reclaim lesson
// inside the app shell. Synthetic specimen at Chris's average scale
// (15 stop / 20 target), skill-chain chips with one explanation sheet,
// side + anchor dropdowns, dials with mono readouts, answer before
// reveal, SVG/JSON export. All numbers come from lib/teaching-lesson
// so picture, readouts and tests agree. Local state only.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ANCHORS,
  DEFAULT_DIALS,
  SPECIMEN_VOLUMES,
  evaluateLesson,
  lessonCandles,
  lessonPrice,
  type AnchorLetter,
  type LessonDials,
  type LessonSide,
  type SkillStep,
} from "@/lib/teaching-lesson";

type Answer = "wait" | "long" | "short" | "pass";

function LessonChart({ mobile, side, anchorLetter, dials, revealed, svgRef }: {
  mobile: boolean;
  side: LessonSide;
  anchorLetter: AnchorLetter;
  dials: LessonDials;
  revealed: boolean;
  svgRef: React.RefObject<SVGSVGElement | null>;
}) {
  const read = evaluateLesson(side, anchorLetter, dials, revealed);
  const candles = lessonCandles(side);
  const future = lessonCandles(side, true);
  // Mobile is a design, not a shrink: phone geometry, no sideways scroll.
  const W = mobile ? 400 : 1200, H = mobile ? 640 : 700;
  const plotL = mobile ? 44 : 58, decisionX = mobile ? 288 : 872;
  const hiddenR = mobile ? 396 : 1028, pillX = mobile ? 302 : 1040;
  const chartT = mobile ? 64 : 70, chartB = mobile ? 452 : 500;
  const volT = mobile ? 476 : 524, volB = mobile ? 560 : 612;
  const lo = side === "short" ? 5950 : 5964, hi = side === "short" ? 6020 : 6034;
  const y = (p: number) => chartT + ((hi - p) / (hi - lo)) * (chartB - chartT);
  const step = (decisionX - plotL) / candles.length;
  const cx = (i: number) => plotL + i * step + step / 2;
  const fstep = (hiddenR - decisionX) / future.length;
  const fx = (i: number) => decisionX + i * fstep + fstep / 2;
  const vwapBase = side === "short" ? 5969 : 6015;
  const vwapDir = side === "short" ? 0.85 : -0.85;
  const vwapAt = (i: number) => vwapBase + i * vwapDir + Math.sin(i / 3.4) * 1.8 * (side === "short" ? 1 : -1);
  const vwap = candles.map((_, i) => `${cx(i)},${y(vwapAt(i))}`).join(" ");
  const band = (d: number) =>
    candles.map((_, i) => `${cx(i)},${y(vwapAt(i) + d)}`).join(" ") +
    " " + candles.map((_, i) => candles.length - 1 - i).map((i) => `${cx(i)},${y(vwapAt(i) - d)}`).join(" ");
  const pillW = mobile ? 94 : 148, pillH = mobile ? 26 : 30;
  const pillFont = mobile ? 12 : 15;
  const pill = (label: string, price: number, fill: string, text: string) => (
    <g key={label} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
      <rect x={pillX} y={y(price) - pillH / 2} width={pillW} height={pillH} rx={5} fill={fill} />
      <text x={pillX + (mobile ? 8 : 12)} y={y(price) + 5} fontSize={pillFont} fontWeight={700} fill={text}>{label}</text>
      <text x={pillX + pillW - (mobile ? 8 : 12)} y={y(price) + 5} fontSize={pillFont} fontWeight={700} textAnchor="end" fill={text}>{price.toFixed(2)}</text>
    </g>
  );
  const grid = side === "short" ? [6010, 6000, 5990, 5980, 5970, 5960] : [6020, 6010, 6000, 5990, 5980, 5970];
  const riskFill = "rgba(240,84,95,0.16)", rewardFill = "rgba(34,195,154,0.14)";
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} data-mobile={mobile} role="img"
      aria-label={`Synthetic MES 5 minute teaching specimen: sweep and reclaim ${side}, ${read.levelLabel} level, anchors A B C, decision line, ${revealed ? "revealed future" : "hidden future"}, stop reference and first obstacle pills, VWAP wave and volume`}
      className="studio-chart">
      <rect x="0" y="0" width={W} height={H} fill="#101622" />
      {grid.map((p) => (
        <g key={p}>
          <line x1={plotL} x2={hiddenR} y1={y(p)} y2={y(p)} stroke="#232e42" strokeWidth="1" />
          {mobile ? (
            <text x={plotL - 5} y={y(p) + 5} textAnchor="end" className="studio-chart-axis">{p}</text>
          ) : (
            <text x={pillX + 4} y={y(p) + 5} className="studio-chart-axis">{p.toFixed(2)}</text>
          )}
        </g>
      ))}
      {[0, 6, 12, 18].map((i) => (
        <line key={i} x1={cx(i)} x2={cx(i)} y1={chartT - 14} y2={volB} stroke="#1c2638" strokeWidth="1" />
      ))}
      {/* position washes into the future side, behind everything else */}
      <rect x={decisionX} y={Math.min(y(read.stop), y(read.ref))} width={hiddenR - decisionX} height={Math.abs(y(read.ref) - y(read.stop))} fill={riskFill} />
      <rect x={decisionX} y={Math.min(y(read.ref), y(read.obstacle))} width={hiddenR - decisionX} height={Math.abs(y(read.obstacle) - y(read.ref))} fill={rewardFill} />
      <rect x={cx(18) - step * 0.62} y={chartT - 16} width={step * 1.24} height={volB - chartT + 16} fill="rgba(245,181,68,0.07)" />
      <polygon points={band(9)} fill="rgba(255,203,114,0.03)" />
      <polyline points={vwap} fill="none" stroke="rgba(255,203,114,0.38)" strokeWidth="1.4" />
      <text x={plotL + 4} y={y(vwapAt(2)) - 8} className="studio-chart-label">vwap</text>
      {/* prior level: hairline dashed, small pill at LEFT origin */}
      <line x1={plotL} x2={decisionX} y1={y(read.level)} y2={y(read.level)} stroke="#7aa2d6" strokeWidth="1" strokeDasharray="5 5" />
      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
        <rect x={plotL} y={y(read.level) - 30} width={118} height={24} rx={4} fill="#1d3557" />
        <text x={plotL + 10} y={y(read.level) - 14} fontSize={13} fontWeight={700} fill="#a9c6ee">{read.levelLabel}&nbsp;&nbsp;{read.level.toFixed(2)}</text>
      </g>
      {/* plan lines to right-edge pills */}
      <line x1={cx(18)} x2={pillX} y1={y(read.stop)} y2={y(read.stop)} stroke="#f0545f" strokeWidth="1.4" />
      <line x1={cx(18)} x2={pillX} y1={y(read.ref)} y2={y(read.ref)} stroke="#e8ecf3" strokeWidth="1.4" />
      <line x1={decisionX} x2={pillX} y1={y(read.obstacle)} y2={y(read.obstacle)} stroke="#22c39a" strokeWidth="1.4" strokeDasharray="6 4" />
      {candles.map(([o, h, l, c], i) => {
        const up = c >= o;
        const col = up ? "#1fb287" : "#f0545f";
        return (
          <g key={i}>
            <line x1={cx(i)} x2={cx(i)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.6" />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={y(Math.max(o, c))} height={Math.max(2.5, Math.abs(y(o) - y(c)))} fill={col} />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={volB - (SPECIMEN_VOLUMES[i] / 54) * (volB - volT)} height={(SPECIMEN_VOLUMES[i] / 54) * (volB - volT)} fill={up ? "rgba(31,178,135,0.34)" : "rgba(240,84,95,0.30)"} />
          </g>
        );
      })}
      {revealed && future.map(([o, h, l, c], i) => {
        const up = c >= o;
        const col = up ? "#1fb287" : "#f0545f";
        return (
          <g key={`f${i}`} opacity="0.92">
            <line x1={fx(i)} x2={fx(i)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.6" />
            <rect x={fx(i) - fstep * 0.31} width={fstep * 0.62} y={y(Math.max(o, c))} height={Math.max(2.5, Math.abs(y(o) - y(c)))} fill={col} />
          </g>
        );
      })}
      <circle cx={cx(18)} cy={y(read.ref)} r="4.5" fill="#101622" stroke="#e8ecf3" strokeWidth="2" />
      <line x1={decisionX} x2={decisionX} y1={chartT - 22} y2={volB} stroke="#ffcb72" strokeWidth="1.2" strokeDasharray="4 4" />
      <text x={decisionX} y={chartT - (mobile ? 28 : 34)} textAnchor="middle" fontSize={mobile ? 13 : 15} fontWeight={700} fill="#ffcb72">{mobile ? "10:05 · decision" : "10:05 CT · decision"}</text>
      {!revealed && (
        <text x={(decisionX + hiddenR) / 2} y={volT + 42} textAnchor="middle" fontSize={mobile ? 12 : 14} fontWeight={800} letterSpacing={mobile ? "1.5" : "2"} fill="#8b96a9">HIDDEN</text>
      )}
      {ANCHORS.map((a) => {
        const price = lessonPrice(side, a.price);
        const chosen = a.letter === anchorLetter;
        const above = side === "short";
        const stem = above ? -1 : 1;
        const cy = Math.min(y(price) + stem * (mobile ? 43 : 52), chartB - (mobile ? 16 : 19));
        return (
          <g key={a.letter}>
            <line x1={cx(a.barIndex)} x2={cx(a.barIndex)} y1={cy - stem * (mobile ? 16 : 19)} y2={y(price) + stem * 5} stroke={chosen ? "#ffcb72" : "#8b96a9"} strokeWidth="1.2" />
            <circle cx={cx(a.barIndex)} cy={y(price) + stem * 3} r="3" fill="#e8ecf3" />
            <circle cx={cx(a.barIndex)} cy={cy} r={mobile ? 14 : 17} fill={chosen ? "#ffcb72" : "#232e42"} stroke={chosen ? "#ffcb72" : "#5b6a82"} strokeWidth="1.4" />
            <text x={cx(a.barIndex)} y={cy + (mobile ? 5 : 6)} textAnchor="middle" fontSize={mobile ? 14 : 16} fontWeight={800} fill={chosen ? "#101622" : "#e8ecf3"}>{a.letter}</text>
          </g>
        );
      })}
      {pill("STOP", read.stop, "#3a2027", "#ff8a92")}
      {pill("REF", read.ref, "#2a3345", "#f4f5f7")}
      {pill("OBST", read.obstacle, "#12332c", "#3fd9b6")}
      {(mobile ? [[0, "08:30"], [12, "09:30"], [18, "10:00"]] : [[0, "08:30"], [6, "09:00"], [12, "09:30"], [18, "10:00"]]).map(([i, t]) => (
        <text key={t as string} x={cx(i as number)} y={volB + 28} textAnchor="middle" className="studio-chart-axis">{t}</text>
      ))}
      {mobile ? (
        <>
          <text x={plotL} y={H - 34} className="studio-chart-axis">synthetic specimen · not market data</text>
          <text x={plotL} y={H - 14} className="studio-chart-axis">{side === "short" ? "PDL 5942.00" : "PDH 6042.00"} off-frame</text>
        </>
      ) : (
        <text x={plotL} y={H - 14} className="studio-chart-axis">synthetic-average specimen · not market data · {side === "short" ? "PDL 5942.00" : "PDH 6042.00"} off-frame</text>
      )}
    </svg>
  );
}

export function TeachingLesson() {
  const [mobile, setMobile] = useState(false);
  const [side, setSide] = useState<LessonSide>("short");
  const [anchorLetter, setAnchorLetter] = useState<AnchorLetter>("A");
  const [dials, setDials] = useState<LessonDials>(DEFAULT_DIALS);
  const [step, setStep] = useState<SkillStep>("Place");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [words, setWords] = useState("");
  const [revealed, setRevealed] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 759px)");
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const read = useMemo(() => evaluateLesson(side, anchorLetter, dials, revealed), [side, anchorLetter, dials, revealed]);
  const sheet = read.chain.find((s) => s.step === step) ?? read.chain[2];

  const reset = (nextSide: LessonSide) => {
    setSide(nextSide);
    setAnswer(null);
    setRevealed(false);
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
    if (!svgRef.current) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent =
      ".studio-chart-axis{fill:#99a9bd;font-size:14px;font-family:Consolas,ui-monospace,monospace}" +
      ".studio-chart-label{fill:#68768c;font-size:13px;font-weight:700}";
    clone.insertBefore(style, clone.firstChild);
    const text = new XMLSerializer().serializeToString(clone);
    download(`sweep-reclaim-${side}-lesson.svg`, new Blob([text], { type: "image/svg+xml" }));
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
            <LessonChart mobile={mobile} side={side} anchorLetter={anchorLetter} dials={dials} revealed={revealed} svgRef={svgRef} />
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
