// Forward-only, authenticated TradingView confirmed 1m bar-close receiver.
import { createTopUpStore } from "@/lib/market-data/top-up-store";
import { handleTradingViewWebhook } from "@/lib/market-data/tradingview";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleTradingViewWebhook(request, createTopUpStore);
}
