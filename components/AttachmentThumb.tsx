"use client";

import { useEffect, useState } from "react";
import type { PlanAttachment } from "@/lib/plan-attachments";
import { attachmentDisplayUrl, getBrowserAttachmentBackend } from "@/lib/plan-attachments-client";

/** Legacy base64 shows directly; stored screenshots fetch a short-lived signed URL when viewed. */
export function AttachmentThumb({ attachment, style }: { attachment: PlanAttachment; style?: React.CSSProperties }) {
  const [src, setSrc] = useState<string | null>(attachment.storage_path ? null : (attachment.local_data_url ?? null));
  useEffect(() => {
    let alive = true;
    if (!attachment.storage_path) { setSrc(attachment.local_data_url ?? null); return; }
    void getBrowserAttachmentBackend().then((backend) => attachmentDisplayUrl(backend, attachment)).then((url) => { if (alive) setSrc(url); });
    return () => { alive = false; };
  }, [attachment]);
  if (!src) return <span className="muted" style={{ fontSize: "0.6875rem" }}>{attachment.storage_path ? "Loading…" : "No preview"}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={attachment.label} style={style} />;
}
