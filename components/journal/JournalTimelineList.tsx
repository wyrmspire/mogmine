"use client";

import Link from "next/link";
import { JOURNAL_KIND_LABELS } from "@/lib/journal-compose";
import { JournalEntryAttachments } from "./JournalEntryAttachments";
import { KeepAsLessonButton } from "./KeepAsLessonButton";
import type { JournalTimelineItem } from "@/lib/journal-timeline";

const WORKSPACE_LABEL = { trading: "Trading", practice: "Practice", lab: "Lab", unassigned: "Unassigned" } as const;
const stamp = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** One timeline row. Entries written here get Edit/Archive through the callbacks; other records link to their canonical page. */
export function JournalTimelineItemCard({ item, onEdit, onArchive }: { item: JournalTimelineItem; onEdit?: (id: string) => void; onArchive?: (id: string) => void }) {
  const entry = item.entry;
  const c = entry?.check_in;
  return <li id={entry ? `entry-${item.record_id}` : undefined} className="specular-card card-pad space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="eyebrow">{WORKSPACE_LABEL[item.workspace]} · {entry ? JOURNAL_KIND_LABELS[entry.kind] : item.kind.replaceAll("-", " ")}</span>
      <time className="muted font-mono tabular-nums text-sm" dateTime={item.activity_at}>{stamp(item.activity_at)}</time>
    </div>
    <h2>{entry ? item.title : <Link href={item.href}>{item.title}</Link>}</h2>
    {entry ? <p className="muted" style={{ whiteSpace: "pre-wrap" }}>{entry.excerpt}</p> : <p className="muted">{item.summary}</p>}
    {entry && <JournalEntryAttachments entryId={item.record_id} legacyIds={entry.attachment_ids} />}
    {c && <p className="muted text-sm">{[c.mood && `Mood ${c.mood}`, c.energy && `Energy ${c.energy}`, c.focus && `Focus ${c.focus}`, c.sleep_hours !== undefined && `Sleep ${c.sleep_hours}h`].filter(Boolean).join(" · ")}</p>}
    <div className="journal-meta muted text-sm">
      {item.market_at && item.workspace === "practice" && <span>Market {item.market_at.length > 10 ? stamp(item.market_at) : item.market_at}</span>}
      {item.market_at && item.workspace !== "practice" && <span>Day {item.market_at.slice(0, 10)}</span>}
      {item.workspace === "unassigned" && <span>Account not assigned</span>}
      {entry && entry.links > 0 && <span>{entry.links} link{entry.links === 1 ? "" : "s"}</span>}
      {entry && entry.attachments > 0 && <span>{entry.attachments} attachment{entry.attachments === 1 ? "" : "s"}</span>}
      {entry?.agent_written && <span className="journal-badge">Written by your agent</span>}
    </div>
    {entry && <div className="journal-actions">
      <button className="btn-secondary" type="button" onClick={() => onEdit?.(item.record_id)}>Edit</button>
      <KeepAsLessonButton entryId={item.record_id} />
      <button className="btn-ghost" type="button" onClick={() => onArchive?.(item.record_id)}>Archive</button>
    </div>}
  </li>;
}
