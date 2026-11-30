"use client";

import Link from "next/link";
import type { PracticeSession } from "@/lib/practice-sessions";

/** Add Trade in Practice: which historical pass the trade records to, or how to get one. */
export function PracticePassNote({ pass }: { pass: PracticeSession | null }) {
  if (!pass) {
    return (
      <p className="banner warn" role="status" style={{ margin: "0 0 12px" }}>
        Start or resume a Practice session to record a practice trade. <Link href="/practice">Open Practice</Link>
      </p>
    );
  }
  return (
    <p className="banner" role="status" style={{ margin: "0 0 12px" }}>
      Recording to <b>{pass.title}</b> · market date {pass.market_date}. It counts toward this practice campaign, not your trading results.
    </p>
  );
}
