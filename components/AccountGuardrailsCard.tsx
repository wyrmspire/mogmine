"use client";

import { useMemo } from "react";
import { defaultAccountId, isReplayAccount } from "@/lib/accounts";
import type { DrawdownMode } from "@/lib/accounts";
import { useAccounts } from "@/lib/accounts-store";
import { evaluateAccountGuardrails } from "@/lib/account-guardrails";
import type { AccountGuardrailStatus } from "@/lib/account-guardrails";
import { formatPercent } from "@/lib/format";
import { formatSessionDate } from "@/lib/session";
import { useJournal } from "@/lib/store";
import { useToday } from "@/lib/ui";

export interface AccountGuardrailsCardProps {
  shield: boolean;
  sessionDate?: string;
  accountId?: string | null;
}

const STATUS_LABEL: Record<AccountGuardrailStatus, string> = {
  clear: "Clear",
  caution: "Caution",
  breached: "Breached",
  unconfigured: "Unconfigured",
};

const DRAWDOWN_LABEL: Record<DrawdownMode, string> = {
  static: "Static",
  trailing: "Trailing",
  trailing_eod: "Trailing EOD",
};

function statusBadgeStyle(status: AccountGuardrailStatus) {
  if (status === "breached") {
    return {
      color: "var(--loss-text)",
      borderColor: "color-mix(in srgb, var(--risk-crimson) 45%, transparent)",
      background: "color-mix(in srgb, var(--risk-crimson) 14%, var(--bg-elevated))",
    };
  }
  if (status === "caution") {
    return {
      color: "var(--warn-amber)",
      borderColor: "color-mix(in srgb, var(--warn-amber) 45%, transparent)",
      background: "color-mix(in srgb, var(--warn-amber) 14%, var(--bg-elevated))",
    };
  }
  if (status === "clear") {
    return {
      color: "var(--profit-text)",
      borderColor: "color-mix(in srgb, var(--profit-emerald) 40%, transparent)",
      background: "color-mix(in srgb, var(--profit-emerald) 12%, var(--bg-elevated))",
    };
  }
  return undefined;
}

function BoundaryBar({
  usedShare,
  caution,
  breached,
  label,
}: {
  usedShare: number;
  caution: boolean;
  breached: boolean;
  label: string;
}) {
  const pct = Math.round(Math.max(0, Math.min(1, usedShare)) * 100);
  const fillClass = breached ? "breached" : caution ? "close" : "";
  return (
    <span
      className={`challenge-meter ${fillClass}`}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

/**
 * Mechanical account limits card (RM-H1): daily loss room, drawdown floor buffer, and evaluation target progress.
 * Strictly factual & neutral (DS-04); never prompts the trader to take a trade.
 */
export function AccountGuardrailsCard({ shield, sessionDate, accountId }: AccountGuardrailsCardProps) {
  const accountsStore = useAccounts();
  const journal = useJournal();
  const { date: todaySession } = useToday();

  const activeAccounts = useMemo(
    () => accountsStore.accounts.filter((account) => !account.archived),
    [accountsStore.accounts],
  );

  const account = useMemo(() => {
    if (accountId != null) {
      return accountsStore.accounts.find((item) => item.id === accountId) ?? null;
    }
    const liveAccounts = activeAccounts.filter((item) => !isReplayAccount(item));
    const preferredId = defaultAccountId(liveAccounts.length ? liveAccounts : activeAccounts, journal.trades);
    return preferredId ? activeAccounts.find((item) => item.id === preferredId) ?? null : null;
  }, [accountId, accountsStore.accounts, activeAccounts, journal.trades]);

  const effectiveSessionDate = sessionDate ?? todaySession ?? undefined;

  const result = useMemo(() => {
    if (!account) return null;
    return evaluateAccountGuardrails(account, journal.trades, effectiveSessionDate);
  }, [account, journal.trades, effectiveSessionDate]);

  if (!accountsStore.hydrated || !journal.hydrated) return null;

  if (!account || !result) {
    return (
      <section
        className="specular-card card-pad"
        aria-labelledby="account-guardrails-title"
        data-screen-state="unconfigured"
        style={{ marginBlock: 14 }}
      >
        <div className="card-head">
          <h2 id="account-guardrails-title" style={{ fontSize: "0.875rem", fontWeight: 800 }}>
            Account Guardrails
          </h2>
          <span className="tag-chip">No account</span>
        </div>
        <p className="muted" style={{ fontSize: "0.8125rem", marginTop: 8 }}>
          No account configured yet. Add an account with limits to track mechanical daily loss, drawdown floor, and target boundaries.
        </p>
      </section>
    );
  }

  return (
    <section
      className="specular-card card-pad"
      aria-labelledby="account-guardrails-title"
      data-screen-state={result.status}
      style={{ marginBlock: 14 }}
    >
      <div className="card-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          <h2 id="account-guardrails-title" style={{ fontSize: "0.875rem", fontWeight: 800 }}>
            Account Guardrails
          </h2>
          <span className="tag-chip">{result.account_name}</span>
        </div>
        <span className="tag-chip" role="status" style={statusBadgeStyle(result.status)}>
          {STATUS_LABEL[result.status]}
        </span>
      </div>

      {result.status === "unconfigured" ? (
        <div style={{ marginTop: 8, display: "grid", gap: 4 }}>
          <p className="muted" style={{ fontSize: "0.8125rem" }}>
            No limits configured on {result.account_name}. Set a daily loss limit, max drawdown, or profit target in account settings to monitor mechanical boundaries.
          </p>
          {result.is_replay && (
            <p className="muted" style={{ fontSize: "0.75rem" }}>
              Replay account trades are excluded from real account guardrails.
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="muted num" style={{ fontSize: "0.75rem", marginTop: 4 }}>
            Mechanical limits · {formatSessionDate(result.session_date)} · gross closed real trades
          </p>

          <div className="account-limits">
            {result.daily && (
              <div className={`account-limit ${result.daily.breached ? "reached" : ""}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <span>Daily loss limit</span>
                  <span className="num">
                    {shield
                      ? result.daily.breached
                        ? "Limit reached"
                        : `${result.daily.remaining_cents > result.daily.limit_cents ? "100%+" : formatPercent(result.daily.remaining_cents / result.daily.limit_cents)} room left`
                      : result.daily.breached
                        ? `Limit reached (${result.daily.formatted_session_pnl} / ${result.daily.formatted_limit})`
                        : `${result.daily.formatted_remaining} room left · ${result.daily.formatted_session_pnl} today`}
                  </span>
                </div>
                <BoundaryBar
                  usedShare={1 - result.daily.remaining_cents / result.daily.limit_cents}
                  caution={result.daily.caution}
                  breached={result.daily.breached}
                  label={`Daily loss limit used: ${Math.round(Math.max(0, Math.min(1, 1 - result.daily.remaining_cents / result.daily.limit_cents)) * 100)}%`}
                />
              </div>
            )}

            {result.drawdown && (
              <div className={`account-limit ${result.drawdown.breached ? "reached" : ""}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <span>Drawdown floor ({DRAWDOWN_LABEL[result.drawdown.mode]})</span>
                  <span className="num">
                    {shield
                      ? result.drawdown.breached
                        ? "Floor reached"
                        : `${formatPercent(result.drawdown.buffer_cents / result.drawdown.max_loss_cents)} buffer left`
                      : result.drawdown.breached
                        ? `Floor breached (${result.drawdown.formatted_floor})`
                        : `${result.drawdown.formatted_buffer} buffer · floor ${result.drawdown.formatted_floor}`}
                  </span>
                </div>
                <BoundaryBar
                  usedShare={1 - result.drawdown.buffer_cents / result.drawdown.max_loss_cents}
                  caution={result.drawdown.caution}
                  breached={result.drawdown.breached}
                  label={`Drawdown limit used: ${Math.round(Math.max(0, Math.min(1, 1 - result.drawdown.buffer_cents / result.drawdown.max_loss_cents)) * 100)}%`}
                />
              </div>
            )}

            {result.profit_target && (
              <div className="account-limit">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <span>Evaluation target</span>
                  <span className="num">
                    {shield
                      ? result.profit_target.reached
                        ? "Target reached"
                        : `${formatPercent(result.profit_target.progress_ratio)} of target`
                      : `${result.profit_target.formatted_progress} / ${result.profit_target.formatted_target_delta}`}
                  </span>
                </div>
                <span className="meter" role="img" aria-label={`Evaluation target progress: ${formatPercent(result.profit_target.progress_ratio)}`}>
                  <i style={{ width: `${Math.max(0, Math.min(1, result.profit_target.progress_ratio)) * 100}%` }} />
                </span>
                {!shield && (
                  <span className="muted num" style={{ fontSize: "0.75rem" }}>
                    {result.profit_target.summary_text}
                  </span>
                )}
              </div>
            )}
          </div>

          {result.provisional && (
            <p className="account-notes num">
              {[
                result.open_trades > 0 ? `${result.open_trades} open` : "",
                result.issues.length > 0 ? `${result.issues.length} unpriced or undated` : "",
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
              · excluded from realized boundaries until closed and priced.
            </p>
          )}
        </>
      )}
    </section>
  );
}
