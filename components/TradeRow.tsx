"use client";

import Link from "next/link";
import { RStrip } from "./RStrip";
import { TradeMoodThumb } from "./MoodShape";
import { formatDuration, formatMoney, formatPoints, formatR } from "@/lib/format";
import { playbookName } from "@/lib/playbooks";
import type { Playbook } from "@/lib/playbooks";
import { usePlaybooks } from "@/lib/playbooks-store";
import { useAccounts } from "@/lib/accounts-store";
import { accountClassificationBadges, isPracticeAccount } from "@/lib/accounts";
import { usePrefs } from "@/lib/prefs";
import { resolveRSize, resultR } from "@/lib/r-size";
import { formatListTime } from "@/lib/time";
import { adherence, holdSeconds, isOpen, tradePnl, tradePoints } from "@/lib/trades";
import type { TradeRecord } from "@/lib/trades";
import { SAMPLE_CAPTION, SAMPLE_CHIP } from "@/lib/fixtures";

interface Props {
  trade: TradeRecord;
  zone: string;
  shield: boolean;
  current?: boolean;
  isReplay?: boolean;
  onOpen?: () => void;
}

/** What the trader captured about this trade, or a nudge when nothing has been captured yet. */
function context(trade: TradeRecord, playbooks: readonly Playbook[]) {
  const parts = [playbookName(trade.playbook_id, playbooks), ...trade.quick_tags].filter(Boolean);
  if (parts.length) return { text: parts.join(" · "), todo: false };
  if (trade.note.trim()) return { text: trade.note.trim(), todo: false };
  return { text: "Needs tags", todo: true };
}

export function TradeRow({ trade, zone, shield, current, isReplay, onOpen }: Props) {
  const { playbooks } = usePlaybooks();
  const pnl = tradePnl(trade);
  const accounts = useAccounts();
  const prefs = usePrefs();
  const account = accounts.accounts.find((item) => item.id === trade.account_id);
  const practice = account ? isPracticeAccount(account) : isReplay;
  const badge = account ? accountClassificationBadges(account).join(" · ") : "Practice";
  const rSize = resolveRSize(trade, accounts.accounts, prefs);
  const r = resultR(trade, rSize);
  const tone = (pnl ?? 0) > 0 ? "positive" : (pnl ?? 0) < 0 ? "negative" : "";
  const info = context(trade, playbooks);
  const score = adherence(trade);
  // Shield mode shows skill, not money: R when there is a stop, points otherwise (UX-64).
  // An open trade shows `Open` where the result goes, and nothing else (OD-38).
  const open = isOpen(trade);
  const headline = open ? "Open" : shield ? (r != null ? formatR(r) : formatPoints(tradePoints(trade), trade.symbol)) : formatMoney(pnl);
  const secondary = open ? "" : shield ? (r != null ? formatPoints(tradePoints(trade), trade.symbol) : "") : formatR(r);
  return (
    <Link href={`/trades/${trade.id}`} className="trade-row" aria-current={current ? "true" : undefined} onClick={onOpen} scroll={!current}>
      <span className="row-main">
        <span className="row-title">
          <strong>{trade.symbol}</strong>
          <span className={`direction ${trade.direction === "LONG" ? "long" : "short"}`}><span aria-hidden="true">{trade.direction === "LONG" ? "▲ " : "▼ "}</span>{trade.direction}</span>
          {practice && <span className="replay-badge">{badge.toUpperCase()}</span>}
          {trade.is_sample && <span className="tag-chip" title={SAMPLE_CAPTION}>{SAMPLE_CHIP}</span>}
          {score && <span className={`seal ${score.followed === score.total ? "full" : ""}`} title="Rules followed">{score.followed}/{score.total}<span className="visually-hidden"> rules followed</span></span>}
          {trade.flagged && <span className="status-mark reviewed" title="Flagged"><span aria-hidden="true">⚑</span><span className="visually-hidden">Flagged</span></span>}
          {trade.review_status === "reviewed" && <span className="status-mark reviewed" title="Reviewed"><span aria-hidden="true">✓</span><span className="visually-hidden">Reviewed</span></span>}
        </span>
        <span className="row-meta">{formatListTime(trade.entry_time, zone)} · {formatDuration(holdSeconds(trade))}</span>
        <span className={`row-context ${info.todo ? "todo" : ""}`}>{info.text}</span>
      </span>
      <TradeMoodThumb trade={trade} />
      <RStrip trade={trade} rSizeCents={rSize.cents} />
      <span className="row-result">
        <b className={tone}>{headline}</b>
        <span>{secondary}</span>
      </span>
    </Link>
  );
}
