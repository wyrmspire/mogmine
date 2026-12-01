"use client";

import { useEffect, useState } from "react";
import type { PlanAttachment } from "@/lib/plan-attachments";
import { attachmentDisplayUrl, getBrowserAttachmentBackend } from "@/lib/plan-attachments-client";

/** SVG chart renders are only ever shown through <img src>, never inlined. Legacy base64 shows directly; stored screenshots fetch a short-lived signed URL when viewed. */
export function AttachmentThumb({ attachment, style }: { attachment: Pick<PlanAttachment, "label" | "storage_path" | "local_data_url">; style?: React.CSSProperties }) {
  // Legacy base64 needs no state; a stored screenshot's signed URL is fetched per storage path.
  const legacy = attachment.storage_path ? null : (attachment.local_data_url ?? null);
  const [signed, setSigned] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!attachment.storage_path) return;
    let alive = true;
    const path = attachment.storage_path;
    void getBrowserAttachmentBackend().then((backend) => attachmentDisplayUrl(backend, attachment)).then((url) => { if (alive) setSigned({ path, url }); });
    return () => { alive = false; };
  }, [attachment]);
  const src = legacy ?? (signed && signed.path === attachment.storage_path ? signed.url : null);
  if (!src) return <span className="muted" style={{ fontSize: "0.6875rem" }}>{attachment.storage_path ? "Loading…" : "No preview"}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={attachment.label} style={style} />;
}
