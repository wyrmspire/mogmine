"use client";

import type { AgentActivityNotice } from "@/lib/agent-activity-notice";

export function AgentActivityBanner({ notices, onView }: {
  notices: readonly AgentActivityNotice[];
  onView: (notice: AgentActivityNotice) => void;
}) {
  return (
    <div aria-live="polite" aria-relevant="additions text">
      {notices.map((notice) => {
        const count = notice.tradeIds.length;
        const summary = `${count} new ${count === 1 ? "trade" : "trades"} in ${notice.accountLabel}`;
        return (
          <div key={notice.accountId === null ? "unassigned" : `account:${notice.accountId}`}
            className="banner" style={{ flexWrap: "wrap", overflowWrap: "anywhere" }}>
            <span>{summary} · Recorded by your agent</span>
            <button type="button" aria-label={`View ${summary}`} onClick={() => onView(notice)}>View</button>
          </div>
        );
      })}
    </div>
  );
}
