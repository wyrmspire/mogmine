/* eslint-disable @typescript-eslint/no-explicit-any -- diagnostics deliberately accept loosely shaped records: malformed or missing data must yield "unavailable", never a type-driven crash. */
// Pure diagnostic check functions for practice sessions, reviews, and backlinks
import type { DiagnosticCheck } from "./types.ts";
import { reviewScopeKey } from "../daily-review-sanitize.ts";
import { capIds } from "./checks.ts";

export function checkPracticeReviewUniqueness(dailyReviews: readonly any[]): DiagnosticCheck {
  if (!dailyReviews) return { id: "practice.review-uniqueness", title: "Practice Review Uniqueness", status: "unavailable", detail: "Daily reviews unavailable." };
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const review of dailyReviews) {
    const key = reviewScopeKey(review);
    if (seen.has(key)) duplicates.push(review.id);
    else seen.add(key);
  }
  return duplicates.length > 0
    ? { id: "practice.review-uniqueness", title: "Practice Review Uniqueness", status: "fail", detail: `Found ${duplicates.length} duplicate reviews.`, evidence: { duplicate_count: duplicates.length, offending_ids: capIds(duplicates) } }
    : { id: "practice.review-uniqueness", title: "Practice Review Uniqueness", status: "pass", detail: "All reviews unique.", evidence: { checked_reviews: dailyReviews.length } };
}

export function checkPracticeBacklinks(practiceSessions: readonly any[], trades: readonly any[], dailyReviews: readonly any[]): DiagnosticCheck {
  if (!practiceSessions || !trades || !dailyReviews) return { id: "practice.backlinks", title: "Practice Session Backlinks", status: "unavailable", detail: "Collections unavailable." };
  const sessionMap = new Map(practiceSessions.map((s) => [s.id, s]));
  const tradeMap = new Map(trades.map((t) => [t.id, t]));
  const reviewMap = new Map(dailyReviews.map((r) => [r.id, r]));
  const broken: string[] = [];
  for (const trade of trades) {
    if (trade.practice_session_id) {
      const session = sessionMap.get(trade.practice_session_id);
      if (!session) broken.push(`trade:${trade.id}->missing_session`);
      else if (!session.trade_ids?.includes(trade.id)) broken.push(`trade:${trade.id}->not_in_session`);
    }
  }
  for (const review of dailyReviews) {
    if (review.practice_session_id) {
      const session = sessionMap.get(review.practice_session_id);
      if (!session) broken.push(`review:${review.id}->missing_session`);
      else if (session.review_id !== review.id) broken.push(`review:${review.id}->mismatched`);
    }
  }
  for (const session of practiceSessions) {
    if (Array.isArray(session.trade_ids)) {
      for (const tid of session.trade_ids) {
        if (!tradeMap.has(tid)) broken.push(`session:${session.id}->missing_trade:${tid}`);
      }
    }
    if (session.review_id && !reviewMap.has(session.review_id)) broken.push(`session:${session.id}->missing_review`);
  }
  return broken.length > 0
    ? { id: "practice.backlinks", title: "Practice Session Backlinks", status: "fail", detail: `Found ${broken.length} backlink violations.`, evidence: { broken_count: broken.length, offending_items: capIds(broken) } }
    : { id: "practice.backlinks", title: "Practice Session Backlinks", status: "pass", detail: "All backlinks valid.", evidence: { sessions_checked: practiceSessions.length } };
}

export function checkPracticeInvalidLinks(practiceSessions: readonly any[], trades: readonly any[], dailyReviews: readonly any[]): DiagnosticCheck {
  if (!practiceSessions || !trades || !dailyReviews) return { id: "practice.invalid-links", title: "Practice Session Context Consistency", status: "unavailable", detail: "Collections unavailable." };
  const sessionMap = new Map(practiceSessions.map((s) => [s.id, s]));
  const mismatches: string[] = [];
  for (const trade of trades) {
    if (trade.practice_session_id) {
      const session = sessionMap.get(trade.practice_session_id);
      if (session && trade.account_id && trade.account_id !== session.account_id) mismatches.push(`trade:${trade.id}->account_mismatch`);
    }
  }
  for (const review of dailyReviews) {
    if (review.practice_session_id) {
      const session = sessionMap.get(review.practice_session_id);
      if (session) {
        if (review.account_id && review.account_id !== session.account_id) mismatches.push(`review:${review.id}->account_mismatch`);
        if (review.session_date && review.session_date !== session.market_date) mismatches.push(`review:${review.id}->date_mismatch`);
      }
    }
  }
  return mismatches.length > 0
    ? { id: "practice.invalid-links", title: "Practice Session Context Consistency", status: "fail", detail: `Found ${mismatches.length} context mismatches.`, evidence: { mismatch_count: mismatches.length, offending_items: capIds(mismatches) } }
    : { id: "practice.invalid-links", title: "Practice Session Context Consistency", status: "pass", detail: "All linked records match session context." };
}
