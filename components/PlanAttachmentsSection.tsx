"use client";

import type { PlanAttachment } from "@/lib/plan-attachments";
import { AttachmentsSection } from "./AttachmentsSection";

interface Props {
  planId: string;
  attachments: PlanAttachment[];
  onChange: (next: PlanAttachment[]) => void;
  /** Practice pass cursor / plan anchor: screenshots captured after it are refused. */
  cutoffIso?: string | null;
  /** Tells the sheet whether an upload is still running, so Save can wait. */
  onBusyChange?: (busy: boolean) => void;
}

/** Plan screenshots: the generic attachments section in controlled mode, owned by the plan sheet. */
export function PlanAttachmentsSection({ planId, ...rest }: Props) {
  return <AttachmentsSection ownerType="plans" ownerId={planId} {...rest} />;
}
