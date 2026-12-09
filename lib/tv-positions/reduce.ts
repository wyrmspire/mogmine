// Pure reducer: folds one owner's staged TradingView position events into trade lifecycles.
// The pings are observations (D-002); a lifecycle here is a READING of them, never a journal trade —
// an agent reviews lifecycles and promotes the real ones into trades by hand.
// Matching rule: Chris runs one position box per (symbol, direction) at a time, and an exit ping's
// price is the exit LEVEL (target or stop), not the entry — so an exit folds into the currently-open
// lifecycle for its (symbol, direction). An alert restart after an edit re-fires the entry: a second
// entry ping while a lifecycle is open REFRESHES it instead of opening a second trade.
import type { TvPositionEvent } from "./events.ts";
import { parseTvPositionBody } from "./parse.ts";

export type TvLifecycleStatus = "open" | "closed_target" | "closed_stop" | "orphan_exit";

export interface TvLifecycle {
  /** `${symbol ?? ticker ?? "?"}|${direction ?? "?"}|${entry_price ?? "?"}` of the opening entry. */
  key: string;
  symbol: string | null;
  ticker: string | null;
  direction: "LONG" | "SHORT" | null;
  status: TvLifecycleStatus;
  entry_price: number | null;
  entry_event_id: string | null;
  opened_at: string | null;
  exit_price: number | null;
  exit_event_id: string | null;
  closed_at: string | null;
  /** Qty / PnL as TradingView reported them on the latest ping for this lifecycle. Never recomputed. */
  qty: number | null;
  pnl: number | null;
  /** True when the entry and its exit landed inside the same minute: order within the bar is unknowable. */
  ambiguous: boolean;
  event_ids: string[];
  /** Machine flags: duplicate_entry_refreshed, entry_price_changed, orphan_exit, ambiguous_same_minute. */
  flags: string[];
}

const minuteOf = (iso: string) => iso.slice(0, 16);

// Reparse at reduce time: a row staged while the parser had a gap sits in storage as
// parse_status "unparsed" even though its raw body parses fine today (the live case: TV's real
// "Stop level" wording, missed by the documented-example parser, left a stop ping unparsed and
// its lifecycle open forever). Re-deriving the parse from the stored raw body here heals those
// rows wherever lifecycles are read, without mutating or rewriting the stored row itself.
// Rows that still do not parse stay unparsed and fold into nothing, exactly as before.
function effectiveEvent(event: TvPositionEvent): TvPositionEvent {
  if (event.parse_status !== "unparsed") return event;
  const reparsed = parseTvPositionBody(event.raw_body);
  if (reparsed.parseStatus !== "parsed") return event;
  return {
    ...event,
    parse_status: "parsed",
    source_format: reparsed.sourceFormat,
    ticker: reparsed.ticker ?? event.ticker,
    symbol: reparsed.symbol ?? event.symbol,
    direction: reparsed.direction ?? event.direction,
    level_hit: reparsed.levelHit,
    price: reparsed.price ?? event.price,
    qty: reparsed.qty ?? event.qty,
    pnl: reparsed.pnl ?? event.pnl,
    event_time: reparsed.eventTime ?? event.event_time,
  };
}

function groupKey(event: TvPositionEvent): string {
  return `${event.symbol ?? event.ticker ?? "?"}|${event.direction ?? "?"}`;
}

export function reduceTvPositionEvents(events: readonly TvPositionEvent[]): TvLifecycle[] {
  const ordered = [...events].map(effectiveEvent).sort((a, b) => {
    const byTime = Date.parse(a.received_at) - Date.parse(b.received_at);
    return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
  });
  const lifecycles: TvLifecycle[] = [];
  const openByGroup = new Map<string, TvLifecycle>();

  const openLifecycle = (event: TvPositionEvent): TvLifecycle => {
    const lifecycle: TvLifecycle = {
      key: `${groupKey(event)}|${event.price ?? "?"}`,
      symbol: event.symbol,
      ticker: event.ticker,
      direction: event.direction,
      status: "open",
      entry_price: event.price,
      entry_event_id: event.id,
      opened_at: event.received_at,
      exit_price: null,
      exit_event_id: null,
      closed_at: null,
      qty: event.qty,
      pnl: event.pnl,
      ambiguous: false,
      event_ids: [event.id],
      flags: [],
    };
    lifecycles.push(lifecycle);
    openByGroup.set(groupKey(event), lifecycle);
    return lifecycle;
  };

  for (const event of ordered) {
    if (event.parse_status !== "parsed") continue;
    const group = groupKey(event);
    if (event.level_hit === "entry") {
      const open = openByGroup.get(group);
      if (!open) {
        openLifecycle(event);
        continue;
      }
      // Alert restart / box edit while a lifecycle is open: refresh, never a second trade.
      open.event_ids.push(event.id);
      if (!open.flags.includes("duplicate_entry_refreshed")) open.flags.push("duplicate_entry_refreshed");
      if (event.price !== null && open.entry_price !== null && event.price !== open.entry_price) {
        if (!open.flags.includes("entry_price_changed")) open.flags.push("entry_price_changed");
        open.entry_price = event.price;
        open.key = `${group}|${event.price}`;
      }
      if (event.qty !== null) open.qty = event.qty;
      continue;
    }
    if (event.level_hit === "target" || event.level_hit === "stop") {
      const open = openByGroup.get(group);
      if (!open) {
        const orphan: TvLifecycle = {
          key: `${group}|?`,
          symbol: event.symbol,
          ticker: event.ticker,
          direction: event.direction,
          status: "orphan_exit",
          entry_price: null,
          entry_event_id: null,
          opened_at: null,
          exit_price: event.price,
          exit_event_id: event.id,
          closed_at: event.received_at,
          qty: event.qty,
          pnl: event.pnl,
          ambiguous: false,
          event_ids: [event.id],
          flags: ["orphan_exit"],
        };
        lifecycles.push(orphan);
        continue;
      }
      open.status = event.level_hit === "target" ? "closed_target" : "closed_stop";
      open.exit_price = event.price;
      open.exit_event_id = event.id;
      open.closed_at = event.received_at;
      open.event_ids.push(event.id);
      if (event.qty !== null) open.qty = event.qty;
      if (event.pnl !== null) open.pnl = event.pnl;
      if (open.opened_at && minuteOf(open.opened_at) === minuteOf(event.received_at)) {
        open.ambiguous = true;
        if (!open.flags.includes("ambiguous_same_minute")) open.flags.push("ambiguous_same_minute");
      }
      openByGroup.delete(group);
    }
    // level_hit "unknown" pings stay in the raw collection only; they fold into nothing.
  }
  return lifecycles;
}
