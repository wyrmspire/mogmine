"use client";

import { useEffect, useRef, useState } from "react";
import {
  isAfterTheFact,
  PLAN_LIMITS,
  PLAN_PRESETS,
  type PlannedLevel,
  type PlanPreset,
  newPlanningSession,
} from "@/lib/plans";
import {
  type PlanAttachment,
  type PlanScopeKind,
  MAX_ATTACHMENT_BYTE_SIZE,
  ALLOWED_ATTACHMENT_MIME_TYPES,
  type AllowedAttachmentMimeType,
} from "@/lib/plan-attachments";
import {
  addPlan,
  getPlan,
  updatePlan,
  usePlansStore,
} from "@/lib/plans-store";
import { activePlaybooks, usePlaybooks } from "@/lib/playbooks-store";
import { NO_SETUP_ID } from "@/lib/playbooks";
import { showToast } from "@/lib/toast";
import { getPrefs } from "@/lib/prefs";
import { getAccountsState } from "@/lib/accounts-store";
import { newPlanScope } from "@/lib/practice-recording";
import { getPracticeSessionsState, updatePracticeSession } from "@/lib/practice-sessions-store";
import { PlanLevelsEditor } from "./PlanLevelsEditor";
import { useInlineSaveText } from "./useSaveLabel";

interface PlanSheetProps {
  sessionDate: string;
  initialPreset?: PlanPreset | null;
  planId?: string | null;
  onClose: () => void;
}

const generatePlanId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `plan-${Date.now()}`;

export function PlanSheet({
  sessionDate,
  initialPreset = "pre_market",
  planId,
  onClose,
}: PlanSheetProps) {
  const existing = planId ? getPlan(planId) : null;
  const { saved } = usePlansStore();
  const saveText = useInlineSaveText(saved ? "saved" : "error");
  const eligiblePlaybooks = activePlaybooks(usePlaybooks().playbooks).filter(
    (p) => p.id !== NO_SETUP_ID,
  );

  const [preset, setPreset] = useState<PlanPreset | "custom">(
    existing ? (existing.preset ?? "custom") : (initialPreset ?? "pre_market"),
  );
  const [customName, setCustomName] = useState(
    existing && !existing.preset ? existing.name : "",
  );
  const [bias, setBias] = useState<"bullish" | "bearish" | "neutral" | null>(
    existing ? (existing.bias ?? null) : null,
  );
  const [selectedPlaybookIds, setSelectedPlaybookIds] = useState<string[]>(
    existing ? [...existing.watch_playbook_ids] : [],
  );
  const [observations, setObservations] = useState(
    existing ? existing.observations : "",
  );
  const [levels, setLevels] = useState<PlannedLevel[]>(
    existing ? [...existing.levels] : [],
  );
  const [scopeKind, setScopeKind] = useState<PlanScopeKind>(
    existing?.scope_kind ?? "shared_prep",
  );
  const [attachments, setAttachments] = useState<PlanAttachment[]>(
    existing?.attachments ? [...existing.attachments] : [],
  );

  const symbol = "MES";

  const dialogRef = useRef<HTMLElement>(null);
  const firstField = useRef<HTMLButtonElement>(null);

  // Calculate default anchor time for presets
  const presetSpec = PLAN_PRESETS.find((p) => p.preset === preset);
  const anchorTimeUtc = existing
    ? existing.anchor_time_utc
    : presetSpec && presetSpec.anchorHourCt != null && presetSpec.anchorMinuteCt != null
    ? new Date(
        Date.UTC(
          Number(sessionDate.slice(0, 4)),
          Number(sessionDate.slice(5, 7)) - 1,
          Number(sessionDate.slice(8, 10)),
          presetSpec.anchorHourCt + 5, // CT is UTC-5 or UTC-6
          presetSpec.anchorMinuteCt,
        ),
      ).toISOString()
    : null;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstField.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [onClose]);

  const addLevel = (created: PlannedLevel) => {
    setLevels((prev) => [...prev, created]);
  };

  const removeLevel = (id: string) => {
    setLevels((prev) => prev.filter((l) => l.id !== id));
  };

  const togglePlaybook = (id: string) => {
    setSelectedPlaybookIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const name =
    preset === "custom"
      ? customName.trim() || "Custom Plan"
      : (presetSpec?.name ?? "Planning Session");

  const save = () => {
    if (existing) {
      updatePlan(existing.id, {
        name,
        bias,
        watch_playbook_ids: selectedPlaybookIds,
        observations,
        levels,
        scope_kind: scopeKind,
        attachments,
      });
      showToast(`Updated ${name}`);
    } else {
      // W10: a new plan records where it belongs, so day reviews of that account (or Practice pass) can link it.
      const prefs = getPrefs();
      const workspace = prefs.activeWorkspace ?? "trading";
      const { accounts } = getAccountsState();
      const { pass, ...scope } = newPlanScope(workspace, prefs, accounts, getPracticeSessionsState().sessions);
      const newPlan = newPlanningSession({
        id: generatePlanId(),
        ...scope,
        session_date: pass?.market_date ?? sessionDate,
        symbol,
        name,
        preset: preset === "custom" ? null : preset,
        anchor_time_utc: anchorTimeUtc,
        observations,
        bias,
        watch_playbook_ids: selectedPlaybookIds,
        levels,
        now: new Date().toISOString(),
      });
      // Attach scope_kind and attachments
      const finalPlan = {
        ...newPlan,
        scope_kind: scopeKind,
        attachments,
      };
      addPlan(finalPlan);
      if (pass && !pass.plan_id) void updatePracticeSession({ workspace, writeTargets: prefs.writeAccountByWorkspace, accounts }, pass.id, { plan_id: newPlan.id });
      showToast(`Saved ${name}`);
    }
    onClose();
  };

  const isAfterFact = isAfterTheFact(new Date().toISOString(), anchorTimeUtc);

  return (
    <div
      className="sheet-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="sheet plan-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-sheet-title"
        ref={dialogRef}
      >
        <div className="sheet-head">
          <div>
            <span className="eyebrow">
              {sessionDate} · {isAfterFact ? "After-the-fact plan" : "Pre-session plan"}
            </span>
            <h2 id="plan-sheet-title">{existing ? "Edit Plan" : "New Plan"}</h2>
            <p>
              {isAfterFact
                ? "This session started already. Edits are tracked after the fact (LV-15)."
                : "Plan your session, key levels, and watch setups in under 10 seconds."}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            style={{ minHeight: 44, minWidth: 44 }}
            onClick={onClose}
            aria-label="Close planning sheet"
          >
            ✕
          </button>
        </div>

        <div className="plan-form-body">
          {/* Preset Selector */}
          <div className="chip-group" role="group" aria-label="Preset selection">
            <h4>Checkpoints</h4>
            <div className="chip-row">
              {PLAN_PRESETS.map((p) => (
                <button
                  key={p.preset}
                  ref={p.preset === "pre_market" && !existing ? firstField : undefined}
                  type="button"
                  className="chip"
                  style={{ minHeight: 44 }}
                  aria-pressed={preset === p.preset}
                  onClick={() => setPreset(p.preset)}
                >
                  {p.name} {p.beforeCt ? `(${p.beforeCt} CT)` : ""}
                </button>
              ))}
              <button
                type="button"
                className="chip"
                style={{ minHeight: 44 }}
                aria-pressed={preset === "custom"}
                onClick={() => setPreset("custom")}
              >
                Custom &ldquo;Pre-…&rdquo;
              </button>
            </div>
          </div>

          {preset === "custom" && (
            <label className="field" style={{ marginTop: 10 }}>
              <span>Custom Checkpoint Name</span>
              <input
                type="text"
                maxLength={PLAN_LIMITS.name}
                placeholder="e.g. Pre-CPI, Pre-FOMC"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </label>
          )}

          {/* Bias */}
          <div className="chip-group" role="group" aria-label="Bias">
            <h4>Session Bias</h4>
            <div className="chip-row">
              {(["bullish", "neutral", "bearish"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  className="chip"
                  style={{ minHeight: 44, minWidth: 44 }}
                  aria-pressed={bias === b}
                  onClick={() => setBias(bias === b ? null : b)}
                >
                  {b === "bullish" ? "▲ Bullish" : b === "bearish" ? "▼ Bearish" : "■ Neutral"}
                </button>
              ))}
            </div>
          </div>

          {/* Planned Levels */}
          <PlanLevelsEditor
            symbol={symbol}
            levels={levels}
            onAddLevel={addLevel}
            onRemoveLevel={removeLevel}
          />

          {/* Watch Playbooks */}
          {eligiblePlaybooks.length > 0 && (
            <div className="chip-group" role="group" aria-label="Watch playbooks">
              <h4>Watch Setups</h4>
              <div className="chip-row">
                {eligiblePlaybooks.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="chip"
                    style={{ minHeight: 44 }}
                    aria-pressed={selectedPlaybookIds.includes(p.id)}
                    onClick={() => togglePlaybook(p.id)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Observations */}
          <div className="chip-group">
            <h4>
              <label htmlFor="plan-observations">Observations & Context</label>
            </h4>
            <textarea
              id="plan-observations"
              className="note-input"
              rows={3}
              maxLength={PLAN_LIMITS.observations}
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
              placeholder="Key levels to watch, news events, structure, or execution reminders…"
            />
          </div>

          {/* Scope Kind & Chart Screenshot Attachments */}
          <div className="chip-group" style={{ marginTop: 14 }}>
            <h4>Plan Scope & Chart Screenshot</h4>
            <div className="chip-row" style={{ marginBottom: 10 }}>
              {(["shared_prep", "account_intention", "practice_pass"] as PlanScopeKind[]).map((sk) => (
                <button
                  key={sk}
                  type="button"
                  className="chip"
                  style={{ minHeight: 44, textTransform: "capitalize" }}
                  aria-pressed={scopeKind === sk}
                  onClick={() => setScopeKind(sk)}
                >
                  {sk.replace("_", " ")}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <label className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44, cursor: "pointer", textAlign: "center" }}>
                <span>📷 Attach Chart Screenshot</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > MAX_ATTACHMENT_BYTE_SIZE) {
                      showToast("Image exceeds 5MB limit");
                      return;
                    }
                    if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(file.type as AllowedAttachmentMimeType)) {
                      showToast("Unsupported image format (use PNG, JPEG, WEBP)");
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = reader.result as string;
                      if (!dataUrl) return;
                      const newAtt: PlanAttachment = {
                        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                        kind: "chart_screenshot",
                        label: file.name.slice(0, 80),
                        mime_type: file.type as AllowedAttachmentMimeType,
                        byte_size: file.size,
                        local_data_url: dataUrl,
                        captured_at: new Date().toISOString(),
                      };
                      setAttachments((prev) => [...prev, newAtt]);
                      showToast("Screenshot attached");
                    };
                    reader.readAsDataURL(file);
                    e.target.value = "";
                  }}
                />
              </label>

              {attachments.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: 8, marginTop: 6 }}>
                  {attachments.map((att, idx) => (
                    <div key={att.id} style={{ position: "relative", background: "var(--bg-inset)", border: "1px solid var(--border-subtle)", borderRadius: 6, padding: 4, textAlign: "center" }}>
                      {att.local_data_url && (
                        <img src={att.local_data_url} alt={att.label} style={{ width: "100%", height: 60, objectFit: "cover", borderRadius: 4 }} />
                      )}
                      <div style={{ fontSize: "0.6875rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>
                        {att.label}
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        style={{ position: "absolute", top: 2, right: 2, background: "rgba(0,0,0,0.7)", color: "#fff", border: "none", borderRadius: "50%", width: 22, height: 22, fontSize: "0.75rem", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", minHeight: 44, minWidth: 44 }}
                        aria-label="Remove attachment"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="note-state" role="status">{saveText}</p>

          <button
            type="button"
            className="btn-primary btn-block"
            onClick={save}
            style={{ minHeight: 44, minWidth: 44, marginTop: 14 }}
          >
            {existing ? "Save Plan Changes" : "Save Planning Session"}
          </button>
        </div>
      </section>
    </div>
  );
}
