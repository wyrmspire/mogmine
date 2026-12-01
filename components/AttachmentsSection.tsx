"use client";

import { useEffect, useRef, useState } from "react";
import type { PlanAttachment } from "@/lib/plan-attachments";
import {
  deleteStoredAttachment,
  getBrowserAttachmentBackend,
  uploadPlanAttachment,
  validateAttachmentFile,
  practiceCutoffError,
} from "@/lib/plan-attachments-client";
import { showToast } from "@/lib/toast";
import { AttachmentThumb } from "./AttachmentThumb";

interface Pending {
  key: string;
  file: File;
  state: "uploading" | "failed";
  message?: string;
}

type Item = Pick<PlanAttachment, "id" | "label" | "storage_path" | "local_data_url"> & { kind?: string; mime_type?: string; byte_size?: number; captured_at?: string };

interface Props {
  ownerType: string;
  ownerId: string;
  /** Controlled mode (plans): the parent owns the list. Omit it to let the section load and manage stored rows. */
  attachments?: PlanAttachment[];
  onChange?: (next: PlanAttachment[]) => void;
  /** Self-managed mode: reports the current attachment ids after every upload or removal. */
  onIdsChange?: (ids: string[]) => void;
  /** Practice pass cursor / plan anchor: screenshots captured after it are refused. */
  cutoffIso?: string | null;
  /** Tells the sheet whether an upload is still running, so Save can wait. */
  onBusyChange?: (busy: boolean) => void;
}

const thumbStyle = { width: "100%", height: 60, objectFit: "cover", borderRadius: 4 } as const;

/** Picker plus attachment grid. Only a fully uploaded and recorded screenshot reaches `onChange`. */
export function AttachmentsSection({ ownerType, ownerId, attachments: controlled, onChange, onIdsChange, cutoffIso, onBusyChange }: Props) {
  const [stored, setStored] = useState<Item[]>([]);
  const attachments: Item[] = controlled ?? stored;
  const [pending, setPending] = useState<Pending[]>([]);
  const [capturedLocal, setCapturedLocal] = useState("");
  const latest = useRef(attachments);
  useEffect(() => { latest.current = attachments; }, [attachments]);
  useEffect(() => {
    if (controlled) return;
    let alive = true;
    void getBrowserAttachmentBackend().then(async (backend) => {
      const listed = await backend?.listRows?.(ownerType, ownerId);
      if (alive && listed && !listed.error) setStored(listed.rows.map((r) => ({ id: r.id, kind: r.kind, label: r.label, storage_path: r.storage_path })));
    });
    return () => { alive = false; };
  }, [controlled, ownerType, ownerId]);
  const commit = (next: Item[]) => {
    if (controlled) onChange?.(next as PlanAttachment[]); else { setStored(next); onIdsChange?.(next.map((i) => i.id)); }
  };
  useEffect(() => { onBusyChange?.(pending.some((p) => p.state === "uploading")); }, [pending, onBusyChange]);

  // In Practice the chart is dated at the pass cursor unless the trader says otherwise; elsewhere, now.
  const capturedAt = () => (capturedLocal ? new Date(capturedLocal).toISOString() : cutoffIso ?? new Date().toISOString());
  const patch = (key: string, next: Partial<Pending> | null) =>
    setPending((prev) => next ? prev.map((p) => (p.key === key ? { ...p, ...next } : p)) : prev.filter((p) => p.key !== key));

  const run = async (item: Pending) => {
    patch(item.key, { state: "uploading", message: undefined });
    const at = capturedAt();
    const backend = await getBrowserAttachmentBackend();
    if (!backend) {
      const cutoff = practiceCutoffError(at, cutoffIso);
      if (cutoff) { patch(item.key, { state: "failed", message: cutoff }); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        if (!dataUrl) { patch(item.key, { state: "failed", message: "Could not read the image." }); return; }
        commit([...latest.current, {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: "chart_screenshot",
          label: item.file.name.slice(0, 80), mime_type: item.file.type as PlanAttachment["mime_type"],
          byte_size: item.file.size, local_data_url: dataUrl, captured_at: at,
        }]);
        patch(item.key, null);
      };
      reader.onerror = () => patch(item.key, { state: "failed", message: "Could not read the image." });
      reader.readAsDataURL(item.file);
      return;
    }
    const result = await uploadPlanAttachment(backend, { planId: ownerId, ownerType, file: item.file, capturedAt: at, cutoffIso });
    if (result.ok) {
      commit([...latest.current, result.attachment]);
      patch(item.key, null);
      showToast("Screenshot uploaded");
    } else {
      patch(item.key, { state: "failed", message: result.message });
    }
  };

  const remove = async (att: Item) => {
    // Stored attachments are deleted for real in every mode (row first — it is authoritative — then the
    // object, whose outcome is reported). Device-only items have no row or object; they just leave the list.
    if (att.storage_path) {
      const backend = await getBrowserAttachmentBackend();
      const gone = backend ? await deleteStoredAttachment(backend, { id: att.id, storage_path: att.storage_path }) : { ok: false as const, message: "Not signed in." };
      if (!gone.ok) { showToast(gone.message); return; }
      if (!gone.object_removed) showToast("Attachment removed; its file could not be deleted from storage.");
    }
    commit(latest.current.filter((x) => x.id !== att.id));
  };

  const pick = (file: File | undefined) => {
    if (!file) return;
    const invalid = validateAttachmentFile(file) ?? practiceCutoffError(capturedAt(), cutoffIso);
    if (invalid) { showToast(invalid); return; }
    const item: Pending = { key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, file, state: "uploading" };
    setPending((prev) => [...prev, item]);
    void run(item);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {cutoffIso && (
        <label className="field">
          <span>Chart captured at (defaults to the pass cursor; can&apos;t be later)</span>
          <input type="datetime-local" value={capturedLocal} onChange={(e) => setCapturedLocal(e.target.value)} />
        </label>
      )}
      <label className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44, cursor: "pointer", textAlign: "center" }}>
        <span>📷 Attach Chart Screenshot</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: "none" }}
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }}
        />
      </label>
      {attachments.some((a) => !a.storage_path) && (
        <p className="muted" style={{ fontSize: "0.6875rem", margin: 0 }}>Attachments without a cloud copy are stored on this device only.</p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: 8 }}>
        {attachments.map((att) => (
          <div key={att.id} style={{ position: "relative", background: "var(--bg-inset)", border: "1px solid var(--border-subtle)", borderRadius: 6, padding: 4, textAlign: "center" }}>
            <AttachmentThumb attachment={att} style={thumbStyle} />
            <div style={{ fontSize: "0.6875rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>{att.label}</div>
            <div className="muted" style={{ fontSize: "0.625rem" }}>{att.kind === "chart_render" ? "Chart render" : att.storage_path ? "Private cloud storage" : "This device only"}</div>
            <button type="button" onClick={() => void remove(att)} aria-label="Remove attachment"
              style={{ position: "absolute", top: 2, right: 2, background: "rgba(0,0,0,0.7)", color: "#fff", border: "none", borderRadius: "50%", fontSize: "0.75rem", cursor: "pointer", minHeight: 44, minWidth: 44 }}>✕</button>
          </div>
        ))}
        {pending.map((p) => (
          <div key={p.key} role="status" style={{ background: "var(--bg-inset)", border: "1px solid var(--border-subtle)", borderRadius: 6, padding: 6, fontSize: "0.6875rem" }}>
            <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.file.name}</div>
            {p.state === "uploading" ? <div>Uploading…</div> : (
              <>
                <div style={{ color: "var(--danger, #c0392b)" }}>{p.message ?? "Upload failed"}</div>
                <button type="button" className="chip" style={{ minHeight: 44 }} onClick={() => void run(p)}>Retry</button>
                <button type="button" className="chip" style={{ minHeight: 44 }} onClick={() => patch(p.key, null)}>Remove</button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
