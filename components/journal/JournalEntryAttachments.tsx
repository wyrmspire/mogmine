"use client";

import { useEffect, useState } from "react";
import { attachmentsForDisplay, getBrowserAttachmentBackend, type StoredAttachmentRow } from "@/lib/plan-attachments-client";
import { AttachmentThumb } from "@/components/AttachmentThumb";

const thumbStyle = { width: "100%", height: 60, objectFit: "cover", borderRadius: 4 } as const;

/**
 * Read-only attachment strip on a journal timeline entry (W14 lane A): images and saved chart SVGs shown
 * directly on the timeline, not only in edit mode. Canonical read (docs/35 §4, D-017): the entry's stored
 * rows win; the entry's legacy `attachment_ids` are resolved only when it has no rows. Renders nothing when
 * there is nothing to show (signed out / local-only mode included).
 */
export function JournalEntryAttachments({ entryId, legacyIds }: { entryId: string; legacyIds: readonly string[] }) {
  const [rows, setRows] = useState<StoredAttachmentRow[] | null>(null);
  const legacyKey = legacyIds.join(",");
  useEffect(() => {
    let alive = true;
    void getBrowserAttachmentBackend().then(async (backend) => {
      if (!backend?.listRows) { if (alive) setRows([]); return; }
      const owned = await backend.listRows("journal_entries", entryId);
      let display: readonly StoredAttachmentRow[] = owned.error ? [] : owned.rows;
      const ids = legacyKey ? legacyKey.split(",") : [];
      if (!display.length && ids.length && backend.listRowsByIds) {
        const legacy = await backend.listRowsByIds(ids);
        if (!legacy.error) display = attachmentsForDisplay(display, legacy.rows);
      }
      if (alive) setRows([...display]);
    });
    return () => { alive = false; };
  }, [entryId, legacyKey]);
  if (!rows?.length) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: 8 }}>
      {rows.map((row) => (
        <div key={row.id} style={{ background: "var(--bg-inset)", border: "1px solid var(--border-subtle)", borderRadius: 6, padding: 4, textAlign: "center" }}>
          <AttachmentThumb attachment={{ label: row.label, storage_path: row.storage_path, local_data_url: null }} style={thumbStyle} />
          <div style={{ fontSize: "0.6875rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>{row.label}</div>
          <div className="muted" style={{ fontSize: "0.625rem" }}>{row.kind === "chart_render" ? "Chart render" : "Screenshot"}</div>
        </div>
      ))}
    </div>
  );
}
