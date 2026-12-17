"use client";
// Practice review in MogCraft Studio language (docs/design/reference/
// astra-studio): navy canvas, chart IS the page, amber eyebrow, huge title,
// decision/HIDDEN honesty, lettered anchors, hairline readouts, almost no
// paragraph text. Screenshot front door; Chris's uncued words first;
// note/picture/action as separate receipts. Local draft only — no upload.
import { useEffect, useRef, useState } from "react";

type Decision = "wait" | "long" | "short" | "pass";
const DRAFT_KEY = "mogmine-studio-review-draft-v1";

// Synthetic specimen (labelled in-chart): sweep & reclaim shape after the
// Astra reference. [open, high, low, close], 5-min bars 08:30-11:00 CT.
const CANDLES: readonly (readonly [number, number, number, number])[] = [
  [5993.2, 5994.4, 5992.6, 5993.8], [5993.8, 5995.6, 5993.4, 5995.2],
  [5995.2, 5995.8, 5994.2, 5994.7], [5994.7, 5996.4, 5994.4, 5996.1],
  [5996.1, 5997.4, 5995.7, 5997.0], [5997.0, 5997.3, 5996.2, 5996.6],
  [5996.6, 5998.6, 5996.4, 5998.3], [5998.3, 6000.4, 5997.9, 6000.0],
  [6000.0, 6001.6, 5999.6, 6001.3], [6001.3, 6003.8, 6001.0, 6003.4],
  [6003.4, 6004.2, 6002.4, 6002.8], [6002.8, 6006.0, 6002.2, 6005.4],
  [6005.4, 6005.9, 6003.6, 6004.1], [6004.1, 6004.6, 6002.6, 6003.0],
  [6003.0, 6003.5, 6001.8, 6002.2], [6002.2, 6002.7, 6001.2, 6001.6],
  [6001.6, 6001.9, 6000.6, 6001.0], [6001.0, 6001.4, 5999.2, 5999.8],
  [5999.8, 6000.5, 5998.4, 5998.9], [5998.9, 5999.6, 5998.2, 5999.3],
  [5999.3, 6001.2, 5999.0, 6000.8], [6000.8, 6002.8, 6000.5, 6002.4],
  [6002.4, 6004.0, 6001.9, 6003.2], [6003.2, 6003.8, 6001.8, 6002.3],
  [6002.3, 6002.8, 6000.9, 6001.3], [6001.3, 6001.6, 5999.9, 6000.3],
  [6000.3, 6000.7, 5997.8, 5998.2], [5998.2, 5998.8, 5996.9, 5997.4],
  [5997.4, 5999.4, 5997.1, 5998.9], [5998.9, 6001.5, 5998.6, 5999.0],
];
const VOLUMES = [38, 52, 55, 46, 50, 52, 54, 58, 51, 62, 47, 66, 60, 48, 52, 47, 57, 55, 44, 47, 57, 63, 52, 50, 50, 44, 59, 62, 54, 48];
const PDH = 6000, STOP = 6002, REF = 5999, PDL = 5990;

function SpecimenChart() {
  const W = 1200, H = 640;
  const plotL = 58, decisionX = 872, hiddenR = 1028, pillX = 1040;
  const chartT = 64, chartB = 452, volT = 472, volB = 556;
  const lo = 5989.2, hi = 6009.2;
  const y = (p: number) => chartT + ((hi - p) / (hi - lo)) * (chartB - chartT);
  const step = (decisionX - plotL) / CANDLES.length;
  const cx = (i: number) => plotL + i * step + step / 2;
  const vwapAt = (i: number) => 5995.1 + i * 0.18 + Math.sin(i / 4.2) * 0.55;
  const vwap = CANDLES.map((_, i) => `${cx(i)},${y(vwapAt(i))}`).join(" ");
  const band = (d: number) =>
    CANDLES.map((_, i) => `${cx(i)},${y(vwapAt(i) + d)}`).join(" ") +
    " " + CANDLES.map((_, i) => CANDLES.length - 1 - i).map((i) => `${cx(i)},${y(vwapAt(i) - d)}`).join(" ");
  const anchors = [
    { letter: "C", i: 11, price: 6006.0, chosen: false },
    { letter: "B", i: 22, price: 6004.0, chosen: false },
    { letter: "A", i: 29, price: 6001.5, chosen: true },
  ];
  const pill = (label: string, price: number, fill: string, text: string) => (
    <g key={label} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
      <rect x={pillX} y={y(price) - 15} width={148} height={30} rx={5} fill={fill} />
      <text x={pillX + 12} y={y(price) + 5} fontSize={15} fontWeight={700} fill={text}>{label}</text>
      <text x={pillX + 136} y={y(price) + 5} fontSize={15} fontWeight={700} textAnchor="end" fill={text}>{price.toFixed(2)}</text>
    </g>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Synthetic MES 5 minute specimen: sweep and reclaim, PDH level, anchors A B C, decision line with hidden future, stop reference and PDL pills, VWAP wave and volume" className="studio-chart">
      <rect x="0" y="0" width={W} height={H} fill="#101622" />
      {/* faint grid */}
      {[6008, 6006, 6004, 5996, 5994, 5992].map((p) => (
        <g key={p}>
          <line x1={plotL} x2={hiddenR} y1={y(p)} y2={y(p)} stroke="#232e42" strokeWidth="1" />
          <text x={pillX + 4} y={y(p) + 5} className="studio-chart-axis">{p.toFixed(2)}</text>
        </g>
      ))}
      {[0, 6, 12, 18, 24].map((i) => (
        <line key={i} x1={cx(i)} x2={cx(i)} y1={chartT - 14} y2={volB} stroke="#1c2638" strokeWidth="1" />
      ))}
      {/* position washes into the hidden future, behind everything else */}
      <rect x={decisionX} y={y(STOP)} width={hiddenR - decisionX} height={y(REF) - y(STOP)} fill="rgba(240,84,95,0.16)" />
      <rect x={decisionX} y={y(REF)} width={hiddenR - decisionX} height={y(PDL) - y(REF)} fill="rgba(34,195,154,0.14)" />
      <rect x={cx(29) - step * 0.62} y={chartT - 16} width={step * 1.24} height={volB - chartT + 16} fill="rgba(245,181,68,0.07)" />
      {/* VWAP wave + bands, quiet */}
      <polygon points={band(1.6)} fill="rgba(255,203,114,0.03)" />
      <polyline points={vwap} fill="none" stroke="rgba(255,203,114,0.38)" strokeWidth="1.4" />
      <text x={plotL + 4} y={y(vwapAt(2)) - 8} className="studio-chart-label">vwap</text>
      {/* prior level: hairline dashed, small pill at LEFT origin */}
      <line x1={plotL} x2={decisionX} y1={y(PDH)} y2={y(PDH)} stroke="#7aa2d6" strokeWidth="1" strokeDasharray="5 5" />
      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">
        <rect x={plotL} y={y(PDH) - 30} width={118} height={24} rx={4} fill="#1d3557" />
        <text x={plotL + 10} y={y(PDH) - 14} fontSize={13} fontWeight={700} fill="#a9c6ee">PDH&nbsp;&nbsp;6000.00</text>
      </g>
      {/* plan lines to right-edge pills */}
      <line x1={cx(29)} x2={pillX} y1={y(STOP)} y2={y(STOP)} stroke="#f0545f" strokeWidth="1.4" />
      <line x1={cx(29)} x2={pillX} y1={y(REF)} y2={y(REF)} stroke="#e8ecf3" strokeWidth="1.4" />
      <line x1={decisionX} x2={pillX} y1={y(PDL)} y2={y(PDL)} stroke="#22c39a" strokeWidth="1.4" />
      {/* candles + volume, no outline, atop washes */}
      {CANDLES.map(([o, h, l, c], i) => {
        const up = c >= o;
        const col = up ? "#1fb287" : "#f0545f";
        return (
          <g key={i}>
            <line x1={cx(i)} x2={cx(i)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.6" />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={y(Math.max(o, c))} height={Math.max(2.5, Math.abs(y(o) - y(c)))} fill={col} />
            <rect x={cx(i) - step * 0.31} width={step * 0.62} y={volB - (VOLUMES[i] / 72) * (volB - volT)} height={(VOLUMES[i] / 72) * (volB - volT)} fill={up ? "rgba(31,178,135,0.34)" : "rgba(240,84,95,0.30)"} />
          </g>
        );
      })}
      <circle cx={cx(29)} cy={y(REF)} r="4.5" fill="#101622" stroke="#e8ecf3" strokeWidth="2" />
      {/* decision vertical + hidden future */}
      <line x1={decisionX} x2={decisionX} y1={chartT - 22} y2={volB} stroke="#ffcb72" strokeWidth="1.2" strokeDasharray="4 4" />
      <text x={decisionX} y={chartT - 34} textAnchor="middle" fontSize={15} fontWeight={700} fill="#ffcb72">11:05 CT · decision</text>
      <text x={(decisionX + hiddenR) / 2} y={volT + 42} textAnchor="middle" fontSize={14} fontWeight={800} letterSpacing="2" fill="#8b96a9">HIDDEN</text>
      {/* lettered anchors pinned to wicks */}
      {anchors.map((a) => (
        <g key={a.letter}>
          <line x1={cx(a.i)} x2={cx(a.i)} y1={y(a.price) - 34} y2={y(a.price) - 5} stroke={a.chosen ? "#ffcb72" : "#8b96a9"} strokeWidth="1.2" />
          <circle cx={cx(a.i)} cy={y(a.price) - 3} r="3" fill="#e8ecf3" />
          <circle cx={cx(a.i)} cy={y(a.price) - 52} r="17" fill={a.chosen ? "#ffcb72" : "#232e42"} stroke={a.chosen ? "#ffcb72" : "#5b6a82"} strokeWidth="1.4" />
          <text x={cx(a.i)} y={y(a.price) - 46} textAnchor="middle" fontSize={16} fontWeight={800} fill={a.chosen ? "#101622" : "#e8ecf3"}>{a.letter}</text>
        </g>
      ))}
      {pill("STOP", STOP, "#3a2027", "#ff8a92")}
      {pill("REF", REF, "#2a3345", "#f4f5f7")}
      {pill("PDL", PDL, "#12332c", "#3fd9b6")}
      {/* time axis */}
      {[[0, "08:30"], [6, "09:00"], [12, "09:30"], [18, "10:00"], [24, "10:30"], [29, "11:00"]].map(([i, t]) => (
        <text key={t as string} x={cx(i as number)} y={volB + 28} textAnchor="middle" className="studio-chart-axis">{t}</text>
      ))}
      <text x={plotL} y={H - 14} className="studio-chart-axis">synthetic specimen · not market data</text>
    </svg>
  );
}

const ANCHOR_ROWS = [
  { letter: "A", name: "Sweep wick", detail: "6001.50 at 11:00 · known 11:05", stop: "Stop 6002.00 / Risk 3.00 pt", chosen: true },
  { letter: "B", name: "Confirmed swing", detail: "6004.00 at 10:20 · known 10:35", stop: "Stop 6004.50 / Risk 5.50 pt", chosen: false },
  { letter: "C", name: "Session extreme", detail: "6006.00 at 09:25 · known 09:30", stop: "Stop 6006.50 / Risk 7.50 pt", chosen: false },
];
const PIPELINE = [
  ["Find", "PDH 6000.00"], ["Measure", "sweep 1.50 pt"], ["Place", "A 6002.00"],
  ["Filter", "Pass"], ["Replay", "Hidden"], ["Explain", "Retained"],
] as const;

export function PracticeReviewStudio() {
  const [words, setWords] = useState("");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [pictureName, setPictureName] = useState<string | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
          <SpecimenChart />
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
          <p className="studio-dial">Reclaim below PDH 1.00 pt / Min 0.50 pt / Cap 2.00 pt / Buffer 2 ticks / PASS</p>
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
