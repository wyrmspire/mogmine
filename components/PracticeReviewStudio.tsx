"use client";
// First furnished Studio surface: practice/trade review inside the shell.
// Real lib/chart-svg canvas, Chris's uncued words FIRST (before any agent read),
// decision incl. wait, and note/picture/action as separate honest receipts.
import { useEffect, useMemo, useRef, useState } from "react";
import { STUDIO_SPECIMEN_META, renderStudioSpecimenSvg } from "@/lib/studio-specimen";

type Decision = "wait" | "long" | "short" | "pass";
const DRAFT_KEY = "mogmine-studio-review-draft-v1";

export function PracticeReviewStudio() {
  const [words, setWords] = useState("");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [pictureName, setPictureName] = useState<string | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const specimenSvg = useMemo(() => renderStudioSpecimenSvg(960, 460), []);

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
      <header className="studio-header">
        <div>
          <p className="studio-eyebrow">
            MOGCRAFT / STUDIO · SYNTHETIC {STUDIO_SPECIMEN_META.symbol} · {STUDIO_SPECIMEN_META.timeframe.toUpperCase()} · {STUDIO_SPECIMEN_META.sessionLabel}
          </p>
          <h1 className="studio-title">{STUDIO_SPECIMEN_META.title}</h1>
        </div>
        <div className="studio-header-right">
          <span className="studio-pill studio-pill-amber">DECISION / HIDDEN</span>
          <span className="studio-pill">LOCAL DRAFT</span>
        </div>
      </header>

      <div className="studio-review-grid">
        <section className="studio-canvas-stage" aria-label="Chart">
          {pictureUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pictureUrl} alt={`Your screenshot: ${pictureName ?? "chosen picture"}`} className="studio-shot" />
          ) : (
            <div className="studio-canvas-svg" dangerouslySetInnerHTML={{ __html: specimenSvg }} />
          )}
          <div className="studio-plan-strip" aria-label="Specimen plan geometry">
            <div><span>Ref</span><b>{STUDIO_SPECIMEN_META.refPrice.toFixed(2)}</b></div>
            <div><span>Entry</span><b>{STUDIO_SPECIMEN_META.entry.toFixed(2)}</b></div>
            <div><span>Stop</span><b>{STUDIO_SPECIMEN_META.stop.toFixed(2)}</b></div>
            <div><span>Target</span><b>{STUDIO_SPECIMEN_META.target.toFixed(2)}</b></div>
            <div><span>Planned R</span><b>{STUDIO_SPECIMEN_META.plannedR.toFixed(2)}R</b></div>
          </div>
          <div className="studio-review-actions">
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPicture(e.target.files?.[0])} />
            <button type="button" className="btn-secondary" style={{ minHeight: 44 }} onClick={() => fileRef.current?.click()}>
              {pictureName ? "Replace screenshot" : "Add screenshot"}
            </button>
            {pictureName && <span className="studio-badge">picture: on this device only</span>}
          </div>
        </section>

        <section className="studio-review-rail" aria-label="Your read">
          <label htmlFor="studio-words"><strong>Your words first</strong></label>
          <textarea
            id="studio-words"
            value={words}
            onChange={(e) => setWords(e.target.value)}
            rows={5}
            placeholder="Terrain, obstacle, what would make you wait…"
          />
          <div className="studio-decisions" role="group" aria-label="Decision">
            {(["long", "short", "wait", "pass"] as Decision[]).map((d) => (
              <button key={d} type="button" className={decision === d ? "btn-primary" : "btn-secondary"} aria-pressed={decision === d} onClick={() => setDecision(d)}>
                {d}
              </button>
            ))}
          </div>
          <button type="button" className="studio-cta" onClick={saveDraft} disabled={!words.trim() && !decision}>
            Save local draft
          </button>
          <ul className="studio-receipts" aria-label="Capture receipts">
            {receipts.map((r) => (
              <li key={r.label}><span>{r.label}</span><span>{r.state}</span></li>
            ))}
          </ul>
          <p className="studio-note">
            Local-only draft. Receipts stay separate; wiring to capture/recovery is the next slice.
          </p>
        </section>
      </div>
    </div>
  );
}
