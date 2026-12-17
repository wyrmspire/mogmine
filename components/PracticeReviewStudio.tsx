"use client";
// First furnished Studio surface: practice/trade review inside the shell.
// Screenshot front door, Chris's uncued words FIRST (before any agent read),
// decision incl. wait, and note/picture/action as separate honest receipts
// (Astra #2 protocol). Local draft only — this surface does not upload;
// capture/recovery are proven in the API, wiring this door to it is next.
import { useEffect, useRef, useState } from "react";

type Decision = "wait" | "long" | "short" | "pass";
const DRAFT_KEY = "mogmine-studio-review-draft-v1";

// Synthetic specimen candles (labelled as such): trade-scale box behind
// candles, opaque muted zones, hairline dashed levels, tiny left labels,
// VWAP wave with bands, volume. Grammar per lib/chart-svg / docs/45 §3.
const CANDLES = [
  [6120, 6132, 6116, 6128], [6128, 6136, 6124, 6130], [6130, 6134, 6118, 6122],
  [6122, 6138, 6120, 6135], [6135, 6144, 6131, 6141], [6141, 6146, 6133, 6136],
  [6136, 6142, 6130, 6140], [6140, 6152, 6138, 6149], [6149, 6155, 6142, 6145],
  [6145, 6150, 6139, 6147], [6147, 6158, 6144, 6154], [6154, 6159, 6146, 6150],
] as const;
const VOLUMES = [42, 38, 55, 61, 74, 58, 49, 82, 66, 52, 71, 60] as const;

function SpecimenChart() {
  const W = 720, H = 360, top = 18, chartH = 252, volTop = 292, volH = 44;
  const lo = 6108, hi = 6172;
  const y = (p: number) => top + ((hi - p) / (hi - lo)) * chartH;
  const step = (W - 70) / CANDLES.length;
  const vwap = CANDLES.map((c, i) => `${46 + i * step + step / 2},${y(6126 + i * 2.1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Synthetic MES 5 minute specimen chart with support and resistance zones, position box, VWAP wave and volume" className="studio-chart">
      <rect x="0" y="0" width={W} height={H} fill="var(--chart-bg)" />
      <rect x="40" y={y(6162)} width={W - 110} height={y(6152) - y(6162)} fill="rgba(217,108,100,0.34)" stroke="rgba(217,108,100,0.8)" strokeDasharray="4 3" />
      <rect x="40" y={y(6126)} width={W - 110} height={y(6116) - y(6126)} fill="rgba(95,162,113,0.34)" stroke="rgba(95,162,113,0.8)" strokeDasharray="4 3" />
      <text x="46" y={y(6162) + 12} className="studio-chart-label">resistance</text>
      <text x="46" y={y(6126) + 12} className="studio-chart-label">support</text>
      {/* position box behind candles: entry 6140, stop 6125, target 6160 */}
      <rect x={46 + 7 * step} y={y(6160)} width={step * 4.4} height={y(6140) - y(6160)} fill="rgba(34,195,154,0.20)" />
      <rect x={46 + 7 * step} y={y(6140)} width={step * 4.4} height={y(6125) - y(6140)} fill="rgba(240,84,95,0.20)" />
      <line x1="40" x2={W - 70} y1={y(6140)} y2={y(6140)} stroke="var(--chart-entry-line)" strokeDasharray="5 4" strokeWidth="1" />
      <text x="46" y={y(6140) - 5} className="studio-chart-label">entry 6140.00</text>
      <polyline points={vwap} fill="none" stroke="#f5b544" strokeWidth="1.6" />
      <text x={W - 150} y={y(6149) - 8} className="studio-chart-label">VWAP</text>
      {CANDLES.map(([o, h, l, c], i) => {
        const x = 46 + i * step + step / 2;
        const up = c >= o;
        const col = up ? "var(--candle-up)" : "var(--candle-down)";
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} stroke={col} strokeWidth="1.4" />
            <rect x={x - step * 0.3} width={step * 0.6} y={y(Math.max(o, c))} height={Math.max(2, Math.abs(y(o) - y(c)))} fill={col} />
            <rect x={x - step * 0.3} width={step * 0.6} y={volTop + volH - (VOLUMES[i] / 90) * volH} height={(VOLUMES[i] / 90) * volH} fill={up ? "var(--chart-volume-up)" : "var(--chart-volume-down)"} />
          </g>
        );
      })}
      {[6160, 6140, 6120].map((p) => (
        <text key={p} x={W - 62} y={y(p) + 4} className="studio-chart-axis">{p.toFixed(2)}</text>
      ))}
      <text x="46" y={H - 8} className="studio-chart-axis">MES · 5m · synthetic specimen, not market data</text>
      <text x={W - 150} y={H - 8} className="studio-chart-axis">08:30–09:25 CT</text>
    </svg>
  );
}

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
    { label: "Action", state: decision ? decision : "not chosen yet" },
  ];

  return (
    <div className="studio-page">
      <header className="studio-hero">
        <p className="studio-eyebrow">Experiences · practice review · local draft</p>
        <h1>What do you see, before anyone helps?</h1>
        <p className="muted">
          Screenshot in, your uncued words first. Waiting is a real answer.
          Nothing here uploads yet — receipts below say exactly what state
          each piece is in, never one blended “saved”.
        </p>
      </header>

      <div className="studio-review-grid">
        <section className="card studio-review-chart" aria-label="Chart">
          {pictureUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pictureUrl} alt={`Your screenshot: ${pictureName ?? "chosen picture"}`} className="studio-shot" />
          ) : (
            <SpecimenChart />
          )}
          <div className="studio-review-actions">
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPicture(e.target.files?.[0])} />
            <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}>
              {pictureName ? "Replace screenshot" : "Add screenshot"}
            </button>
            {pictureName && <span className="studio-badge">picture: on this device only</span>}
          </div>
        </section>

        <section className="card studio-review-rail" aria-label="Your read">
          <label htmlFor="studio-words"><strong>Your words first</strong></label>
          <textarea
            id="studio-words"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            rows={6}
            placeholder="Terrain, obstacle, what would make you wait…"
          />
          <div className="studio-decisions" role="group" aria-label="Decision">
            {(["wait", "long", "short", "pass"] as Decision[]).map((d) => (
              <button key={d} type="button" className={decision === d ? "btn-primary" : "btn-secondary"} aria-pressed={decision === d} onClick={() => setDecision(d)}>
                {d}
              </button>
            ))}
          </div>
          <button type="button" className="btn-primary btn-block" onClick={saveDraft} disabled={!words.trim() && !decision}>
            Save local draft
          </button>
          <ul className="studio-receipts" aria-label="Capture receipts">
            {receipts.map((r) => (
              <li key={r.label}><span>{r.label}</span><span>{r.state}</span></li>
            ))}
          </ul>
          <p className="muted studio-note">
            Recovery and capture are proven in the API (pass-scoped reads,
            idempotent confirm). Wiring this door to that capture path is the
            next slice; until then this draft never leaves the device.
          </p>
        </section>
      </div>
    </div>
  );
}
