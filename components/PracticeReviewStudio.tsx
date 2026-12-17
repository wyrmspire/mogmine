"use client";
// Practice review in MogCraft Studio language (docs/design/reference/
// astra-studio): navy canvas, chart IS the page, amber eyebrow, huge title,
// decision/HIDDEN honesty, lettered anchors, hairline readouts, almost no
// paragraph text. Screenshot front door; Chris's uncued words first;
// note/picture/action as separate receipts. Local draft only — no upload.
import { useEffect, useRef, useState } from "react";

type Decision = "wait" | "long" | "short" | "pass";
const DRAFT_KEY = "mogmine-studio-review-draft-v1";

// Synthetic-average specimen (labelled in-chart), geometry scaled to DEV
// medians (2026-01-26..08-28, geometry only): morning range ~50pt,
// 5m bar ~6.5pt, PDH sweep/reclaim a few points, swing leg ~16pt.
// [open, high, low, close], 19 five-min bars 08:30-10:00 CT, decision 10:05.
const CANDLES: readonly (readonly [number, number, number, number])[] = [
  [5962, 5968, 5956, 5966], [5966, 5974, 5963, 5972],
  [5972, 5976, 5966, 5969], [5969, 5979, 5967, 5977],
  [5977, 5986, 5974, 5983], [5983, 5988, 5978, 5981],
  [5981, 5991, 5979, 5989], [5989, 5999, 5986, 5996],
  [5996, 6005, 5993, 6002], [6002, 6015, 5999, 6008],
  [6008, 6010, 5998, 6001], [6001, 6004, 5993, 5996],
  [5996, 6000, 5989, 5992], [5992, 5997, 5986, 5994],
  [5994, 6007, 5992, 6001], [6001, 6003, 5994, 5997],
  [5997, 5999, 5990, 5993], [5993, 5996, 5985, 5988],
  [5988, 6001.5, 5986, 5987.5],
];
const VOLUMES = [31, 36, 28, 34, 39, 30, 37, 44, 42, 48, 46, 38, 33, 29, 41, 35, 31, 27, 45];
const PDH = 5992, STOP = 6002.5, REF = 5987.5, OBSTACLE = 5976, TARGET = 5967.5, PDL = 5942;

function SpecimenChart({ mobile }: { mobile: boolean }) {
  // Mobile is a design, not a shrink (Chris 2026-12-16 22:54 CT: a
  // horizontal-scroll chart is not a mobile chart). Phone geometry is
  // drawn for ~390px: decision, stop, first obstacle and pills all in
  // frame, no sideways scroll. Desktop geometry is unchanged.
  const W = mobile ? 400 : 1200, H = mobile ? 640 : 700;
  const plotL = mobile ? 44 : 58, decisionX = mobile ? 288 : 872;
  const hiddenR = mobile ? 396 : 1028, pillX = mobile ? 302 : 1040;
  const chartT = mobile ? 64 : 70, chartB = mobile ? 452 : 500;
  const volT = mobile ? 476 : 524, volB = mobile ? 560 : 612;
  const lo = 5950, hi = 6020;
  const y = (p: number) => chartT + ((hi - p) / (hi - lo)) * (chartB - chartT);
  const step = (decisionX - plotL) / CANDLES.length;
  const cx = (i: number) => plotL + i * step + step / 2;
  const vwapAt = (i: number) => 5969 + i * 0.85 + Math.sin(i / 3.4) * 1.8;
  const vwap = CANDLES.map((_, i) => `${cx(i)},${y(vwapAt(i))}`).join(" ");
  const band = (d: number) =>
    CANDLES.map((_, i) => `${cx(i)},${y(vwapAt(i) + d)}`).join(" ") +
    " " + CANDLES.map((_, i) => CANDLES.length - 1 - i).map((i) => `${cx(i)},${y(vwapAt(i) - d)}`).join(" ");
  const anchors = [
    { letter: "C", i: 9, price: 6015, chosen: false },
    { letter: "B", i: 14, price: 6007, chosen: false },
    { letter: "A", i: 18, price: 6001.5, chosen: true },
  ];
  const pillW = mobile ? 94 : 148, pillH = mobile ? 26 : 30;
  const pillFont = mobile ? 12 : 15;
  const pill = (label: string, price: number, fill: string, text: string) => (
    <g key={label} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
      <rect x={pillX} y={y(price) - pillH / 2} width={pillW} height={pillH} rx={5} fill={fill} />
      <text x={pillX + (mobile ? 8 : 12)} y={y(price) + 5} fontSize={pillFont} fontWeight={700} fill={text}>{label}</text>
      <text x={pillX + pillW - (mobile ? 8 : 12)} y={y(price) + 5} fontSize={pillFont} fontWeight={700} textAnchor="end" fill={text}>{price.toFixed(2)}</text>
    </g>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} data-mobile={mobile} role="img" aria-label="Synthetic MES 5 minute specimen: sweep and reclaim, PDH level, anchors A B C, decision line with hidden future, stop reference and PDL pills, VWAP wave and volume" className="studio-chart">
      <rect x="0" y="0" width={W} height={H} fill="#101622" />
      {/* faint grid */}
      {[6010, 6000, 5990, 5980, 5970, 5960].map((p) => (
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
      {/* position washes into the hidden future, behind everything else */}
      <rect x={decisionX} y={y(STOP)} width={hiddenR - decisionX} height={y(REF) - y(STOP)} fill="rgba(240,84,95,0.16)" />
      <rect x={decisionX} y={y(REF)} width={hiddenR - decisionX} height={y(OBSTACLE) - y(REF)} fill="rgba(34,195,154,0.14)" />
      <rect x={cx(18) - step * 0.62} y={chartT - 16} width={step * 1.24} height={volB - chartT + 16} fill="rgba(245,181,68,0.07)" />
      {/* VWAP wave + bands, quiet */}
      <polygon points={band(9)} fill="rgba(255,203,114,0.03)" />
      <polyline points={vwap} fill="none" stroke="rgba(255,203,114,0.38)" strokeWidth="1.4" />
      <text x={plotL + 4} y={y(vwapAt(2)) - 8} className="studio-chart-label">vwap</text>
      {/* prior level: hairline dashed, small pill at LEFT origin */}
      <line x1={plotL} x2={decisionX} y1={y(PDH)} y2={y(PDH)} stroke="#7aa2d6" strokeWidth="1" strokeDasharray="5 5" />
      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
        <rect x={plotL} y={y(PDH) - 30} width={118} height={24} rx={4} fill="#1d3557" />
        <text x={plotL + 10} y={y(PDH) - 14} fontSize={13} fontWeight={700} fill="#a9c6ee">PDH&nbsp;&nbsp;5992.00</text>
      </g>
      {/* plan lines to right-edge pills */}
      <line x1={cx(18)} x2={pillX} y1={y(STOP)} y2={y(STOP)} stroke="#f0545f" strokeWidth="1.4" />
      <line x1={cx(18)} x2={pillX} y1={y(REF)} y2={y(REF)} stroke="#e8ecf3" strokeWidth="1.4" />
      <line x1={decisionX} x2={pillX} y1={y(OBSTACLE)} y2={y(OBSTACLE)} stroke="#22c39a" strokeWidth="1.4" strokeDasharray="6 4" />
      {/* candles + volume, no outline, atop washes */}
      {CANDLES.map(([o, h, l, c], i) => {
        const up = c >= o;
        const col = up ? "#1fb287" : "#f0545f";
        return (
          <g key={i}>
            <line x1={cx(i)} x2={cx(i)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.6" />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={y(Math.max(o, c))} height={Math.max(2.5, Math.abs(y(o) - y(c)))} fill={col} />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={volB - (VOLUMES[i] / 54) * (volB - volT)} height={(VOLUMES[i] / 54) * (volB - volT)} fill={up ? "rgba(31,178,135,0.34)" : "rgba(240,84,95,0.30)"} />
          </g>
        );
      })}
      <circle cx={cx(18)} cy={y(REF)} r="4.5" fill="#101622" stroke="#e8ecf3" strokeWidth="2" />
      {/* decision vertical + hidden future */}
      <line x1={decisionX} x2={decisionX} y1={chartT - 22} y2={volB} stroke="#ffcb72" strokeWidth="1.2" strokeDasharray="4 4" />
      <text x={decisionX} y={chartT - (mobile ? 28 : 34)} textAnchor="middle" fontSize={mobile ? 13 : 15} fontWeight={700} fill="#ffcb72">{mobile ? "10:05 · decision" : "10:05 CT · decision"}</text>
      <text x={(decisionX + hiddenR) / 2} y={volT + 42} textAnchor="middle" fontSize={mobile ? 12 : 14} fontWeight={800} letterSpacing={mobile ? "1.5" : "2"} fill="#8b96a9">HIDDEN</text>
      {/* lettered anchors pinned to wicks */}
      {anchors.map((a) => (
        <g key={a.letter}>
          <line x1={cx(a.i)} x2={cx(a.i)} y1={y(a.price) - (mobile ? 28 : 34)} y2={y(a.price) - 5} stroke={a.chosen ? "#ffcb72" : "#8b96a9"} strokeWidth="1.2" />
          <circle cx={cx(a.i)} cy={y(a.price) - 3} r="3" fill="#e8ecf3" />
          <circle cx={cx(a.i)} cy={y(a.price) - (mobile ? 43 : 52)} r={mobile ? 14 : 17} fill={a.chosen ? "#ffcb72" : "#232e42"} stroke={a.chosen ? "#ffcb72" : "#5b6a82"} strokeWidth="1.4" />
          <text x={cx(a.i)} y={y(a.price) - (mobile ? 38 : 46)} textAnchor="middle" fontSize={mobile ? 14 : 16} fontWeight={800} fill={a.chosen ? "#101622" : "#e8ecf3"}>{a.letter}</text>
        </g>
      ))}
      {pill("STOP", STOP, "#3a2027", "#ff8a92")}
      {pill("REF", REF, "#2a3345", "#f4f5f7")}
      {pill("OBST", OBSTACLE, "#12332c", "#3fd9b6")}
      {/* time axis */}
      {(mobile ? [[0, "08:30"], [12, "09:30"], [18, "10:00"]] : [[0, "08:30"], [6, "09:00"], [12, "09:30"], [18, "10:00"]]).map(([i, t]) => (
        <text key={t as string} x={cx(i as number)} y={volB + 28} textAnchor="middle" className="studio-chart-axis">{t}</text>
      ))}
      {mobile ? (
        <>
          <text x={plotL} y={H - 34} className="studio-chart-axis">synthetic specimen · not market data</text>
          <text x={plotL} y={H - 14} className="studio-chart-axis">PDL 5942.00 off-frame</text>
        </>
      ) : (
        <text x={plotL} y={H - 14} className="studio-chart-axis">synthetic-average specimen · not market data · PDL 5942.00 off-frame</text>
      )}
    </svg>
  );
}

const ANCHOR_ROWS = [
  { letter: "A", name: "Sweep wick", detail: "6001.50 at 10:00 · known 10:05", stop: "Stop 6002.50 / Risk 15.00 pt", chosen: true },
  { letter: "B", name: "Confirmed swing", detail: "6007.00 at 09:40 · known 09:50", stop: "Stop 6008.00 / Risk 20.50 pt", chosen: false },
  { letter: "C", name: "Session extreme", detail: "6015.00 at 09:15 · known 09:20", stop: "Stop 6016.00 / Risk 28.50 pt", chosen: false },
];
const PIPELINE = [
  ["Find", "PDH 5992.00"], ["Measure", "sweep 9.50 pt"], ["Place", "A 6002.50"],
  ["Filter", "Pass"], ["Replay", "Hidden"], ["Explain", "Retained"],
] as const;

export function PracticeReviewStudio() {
  const [mobile, setMobile] = useState(false);
  const [words, setWords] = useState("");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [pictureName, setPictureName] = useState<string | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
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
        if (draft.decision) setDecision(draft.decision);
      }
    } catch { /* draft is best-effort */ }
  }, []);

  const saveDraft = () => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ words, decision }));
      setSavedAt(new Date().toLocaleTimeString());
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
          <h1>Sweep &amp; reclaim / short?</h1>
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
          <SpecimenChart mobile={mobile} />
        )}
      </section>

      {!pictureUrl && (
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
          <p className="studio-dial">Reclaim below PDH 4.50 pt / Min 2.00 pt / Cap 8.00 pt / Buffer 4 ticks / PASS · first obstacle 5976.00 = 0.77R · target 5967.50 = 20.00 pt</p>
          <p className="studio-diff">vs. default A / Same decision · passes · same stop</p>
          <ol className="studio-pipeline" aria-label="Find, measure, place, filter, replay, explain">
            {PIPELINE.map(([name, value]) => (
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
            Save local draft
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
