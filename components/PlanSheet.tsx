"use client";

import { useEffect, useRef, useState } from "react";
import {
  isAfterTheFact,
  PLAN_LIMITS,
  PLAN_PRESETS,
  type PlanIntentions,
  type PlannedLevel,
  type PlanPreset,
  newPlanningSession,
} from "@/lib/plans";
import { type PlanAttachment, type PlanScopeKind } from "@/lib/plan-attachments";
import { getBrowserAttachmentBackend, planAttachmentsToPersist } from "@/lib/plan-attachments-client";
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
import { WeekFocusBanner } from "./development/WeekFocusBanner";
import { PlanLevelsEditor } from "./PlanLevelsEditor";
import { PlanAttachmentsSection } from "./PlanAttachmentsSection";
import { PlanIntentionsEditor } from "./PlanIntentionsEditor";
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

  const [intentions, setIntentions] = useState<PlanIntentions>(existing?.intentions ?? {});
  const [uploadBusy, setUploadBusy] = useState(false);
  // The id exists before save, so an uploaded screenshot's metadata row can name its plan.
  const [planIdRef] = useState(() => existing?.id ?? generatePlanId());

  // Canonical attachments live in stored rows (docs/35 §4, D-017): when this plan has rows they ARE the
  // list. The plan record's own list seeds the sheet only as the fallback for plans with no rows (and it
  // keeps holding the device-only items, which have no row).
  useEffect(() => {
    let alive = true;
    void getBrowserAttachmentBackend().then(async (backend) => {
      const listed = await backend?.listRows?.("plans", planIdRef);
      if (!alive || !listed || listed.error || !listed.rows.length) return;
      setAttachments(listed.rows.map((r) => ({
        id: r.id, kind: r.kind as PlanAttachment["kind"], label: r.label,
        mime_type: r.mime_type as PlanAttachment["mime_type"], byte_size: r.byte_size,
        storage_path: r.storage_path, captured_at: r.captured_at,
      })));
    });
    return () => { alive = false; };
  }, [planIdRef]);
  // Practice: screenshots may not be dated after the pass cursor (or the plan's anchor).
  const [cutoffIso] = useState<string | null>(() => {
    const prefs = getPrefs();
    const { sessions } = getPracticeSessionsState();
    const passId = existing?.practice_session_id
      ?? (!existing && (prefs.activeWorkspace ?? "trading") === "practice"
        ? newPlanScope("practice", prefs, getAccountsState().accounts, sessions).practice_session_id : undefined);
    const pass = passId ? sessions.find((x) => x.id === passId) : undefined;
    return pass?.cursor_time ?? (existing?.practice_session_id ? existing.anchor_time_utc : null);
  });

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
    if (uploadBusy) { showToast("Wait for the screenshot upload to finish"); return; }
    if (existing) {
      updatePlan(existing.id, {
        name,
        bias,
        watch_playbook_ids: selectedPlaybookIds,
        observations,
        levels,
        scope_kind: scopeKind,
        // Only device-only items are written to the record; row-backed attachments live in their row (D-017).
        attachments: planAttachmentsToPersist(attachments),
        intentions,
      });
      showToast(`Updated ${name}`);
    } else {
      // W10: a new plan records where it belongs, so day reviews of that account (or Practice pass) can link it.
      const prefs = getPrefs();
      const workspace = prefs.activeWorkspace ?? "trading";
      const { accounts } = getAccountsState();
      const { pass, ...scope } = newPlanScope(workspace, prefs, accounts, getPracticeSessionsState().sessions);
      const newPlan = newPlanningSession({
        id: planIdRef,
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
      // Attach scope_kind and the device-only attachments (row-backed ones live in their rows, D-017)
      const finalPlan = {
        ...newPlan,
        scope_kind: scopeKind,
        attachments: planAttachmentsToPersist(attachments),
        ...(Object.values(intentions).some((v) => v?.trim()) ? { intentions } : {}),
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
            <WeekFocusBanner />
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

            <PlanAttachmentsSection
              planId={planIdRef}
              attachments={attachments}
              onChange={setAttachments}
              cutoffIso={cutoffIso}
              onBusyChange={setUploadBusy}
            />
          </div>

          <PlanIntentionsEditor value={intentions} onChange={setIntentions} />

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
