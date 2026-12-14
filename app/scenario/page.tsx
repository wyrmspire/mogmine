import type { Metadata } from "next";
import { ScenarioDrill } from "@/components/ScenarioDrill";
import { ScenarioInbox } from "@/components/ScenarioInbox";
import { drillDesk, drillEnabled } from "@/lib/scenario/drill-server";
import "./scenario.css";

export const metadata: Metadata = { title: "Scenario — MogMine" };
export const dynamic = "force-dynamic";

// One surface (docs/44/45): the inbox of imported scenarios always renders
// (honest unavailable state until the docs/43 migration is applied); the
// local drill joins it only where a bar file is named.
export default function ScenarioPage() {
  return (
    <main className="page scn">
      <ScenarioInbox />
      {drillEnabled() && <ScenarioDrill first={drillDesk().next()} />}
    </main>
  );
}
