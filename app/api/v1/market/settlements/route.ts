// Records a trader-stated settlement using the agent write scope.
import { handleRecordSettlementRequest } from "@/lib/agent/settlement-record";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) { return handleRecordSettlementRequest(request); }
