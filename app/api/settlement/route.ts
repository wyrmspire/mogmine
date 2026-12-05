import { NextRequest, NextResponse } from "next/server";
import { productionSettlementSource } from "@/lib/agent/production-settlement-source";

export const runtime = "nodejs";

// The device's settlement read (LV-02): the server chain — trader stated, then CME, then the
// Yahoo 1d close as a labelled proxy — resolved once, server-side, so the trade chart's PDC
// and floor pivots are the values the agent and GET /api/v1/levels report. Composition lives
// at this route layer; the store-backed source never enters lib/agent/handle.ts's graph.
export async function GET(request: NextRequest) {
  const symbol = request.nextUrl.searchParams.get("symbol")?.toUpperCase();
  const sessionDate = request.nextUrl.searchParams.get("session_date") ?? "";
  if ((symbol !== "MES" && symbol !== "MNQ") || !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) {
    return NextResponse.json({ error: "A supported symbol and session_date are required" }, { status: 400 });
  }
  const quote = await productionSettlementSource()(symbol, sessionDate).catch(() => null);
  if (!quote) return NextResponse.json({ error: "No settlement is available for that session" }, { status: 404 });
  return NextResponse.json({ quote });
}
