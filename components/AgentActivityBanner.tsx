"use client";

import type { AgentActivityNotice } from "@/lib/agent-activity-notice";

export function AgentActivityBanner({ notices, otherWorkspaceCount = 0, onView, onDismiss }: {
  notices: readonly AgentActivityNotice[];
  otherWorkspaceCount?: number;
  onView: (notice: AgentActivityNotice) => void;
  onDismiss?: (notice: AgentActivityNotice) => void;
}) {
  if (notices.length === 0 && otherWorkspaceCount === 0) return null;

  return (
    <div aria-live="polite" aria-relevant="additions text" style={{ display: "grid", gap: 8, marginBottom: 14 }}>
      {notices.map((notice) => {
        const count = notice.tradeIds.length;
        const summary = `${count} new ${count === 1 ? "trade" : "trades"} in ${notice.accountLabel}`;
        return (
          <div key={notice.accountId === null ? "unassigned" : `account:${notice.accountId}`}
            className="banner" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, overflowWrap: "anywhere" }}>
            <span>{summary} · Recorded by your agent</span>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button type="button" className="btn-secondary" style={{ minHeight: 44, minWidth: 44, padding: "0 12px" }} aria-label={`View ${summary}`} onClick={() => onView(notice)}>View</button>
              {onDismiss && (
                <button type="button" className="btn-ghost" style={{ minHeight: 44, minWidth: 44, padding: "0 8px" }} aria-label={`Dismiss notice for ${notice.accountLabel}`} onClick={() => onDismiss(notice)}>✕</button>
              )}
            </div>
          </div>
        );
      })}
      {otherWorkspaceCount > 0 && (
        <div className="banner muted" style={{ fontSize: "0.8125rem", padding: "8px 12px" }}>
          <span>{otherWorkspaceCount} other agent {otherWorkspaceCount === 1 ? "notice" : "notices"} in another workspace.</span>
        </div>
      )}
    </div>
  );
}
