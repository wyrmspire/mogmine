"use client";
import Link from "next/link";
import type { DayEvidence } from "@/lib/development-progress";
import { formatSessionDate } from "@/lib/session";
import { formatListTime } from "@/lib/time";

const Group = ({ title, count, children }: { title: string; count: number; children: React.ReactNode }) =>
  <div className="dev-group"><h4>{title} <span className="num">{count}</span></h4>{count > 0 ? children : <p className="dev-faint">None</p>}</div>;

/** One session day inside the weekly review: the daily review (read-only), Trading and Practice shown apart. */
export function WeekDayPanel({ day, today }: { day: DayEvidence; today: string }) {
  const review = day.reviews.find((r) => r.status === "done") ?? day.reviews[0];
  const weekend = [0, 6].includes(new Date(`${day.date}T00:00:00Z`).getUTCDay());
  return <article className={`dev-day card${day.date === today ? " is-today" : ""}${weekend ? " is-weekend" : ""}`} aria-label={formatSessionDate(day.date, true)}>
    <header><h3>{formatSessionDate(day.date)}</h3>
      <Link href={`/review/day/${day.date}`} className="dev-small-link">{review ? "Open review" : "Start review"}</Link></header>
    <div className="dev-group">
      <h4>Daily review</h4>
      {review ? <>
        <p className="dev-muted">{review.status === "done" ? "Done" : "Draft"} · {review.points.length} point{review.points.length === 1 ? "" : "s"}{day.reviews.length > 1 ? ` · ${day.reviews.length} scopes` : ""}</p>
        {review.lesson && <p className="dev-lesson">{review.lesson}</p>}
      </> : <p className="dev-faint">No review yet</p>}
    </div>
    <Group title="Trading" count={day.tradingTrades.length}><ul>{day.tradingTrades.map((t) => <li key={t.id}>
      <Link href={`/trades/${t.id}`}>{t.symbol} {t.direction}</Link> <span className="dev-faint num">{formatListTime(t.entry_time)}</span></li>)}</ul></Group>
    <Group title="Practice" count={day.practiceTrades.length + day.passes.length}><ul>
      {day.passes.map((p) => <li key={p.id}><Link href="/practice">{p.title || "Pass"}</Link> <span className="dev-faint">{p.status}</span></li>)}
      {day.practiceTrades.length > 0 && <li>{day.practiceTrades.length} rep{day.practiceTrades.length === 1 ? "" : "s"}</li>}</ul></Group>
    <Group title="Plans" count={day.plans.length}><ul>{day.plans.map((p) => <li key={p.id}>{p.name}</li>)}</ul></Group>
    <Group title="Journal" count={day.journal.length}><ul>{day.journal.map((e) => <li key={e.id}>{e.title || e.body.slice(0, 60) || e.kind}</li>)}</ul></Group>
  </article>;
}
