import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ScenarioDrill } from "@/components/ScenarioDrill";
import { drillDesk, drillEnabled } from "@/lib/scenario/drill-server";
import "./scenario.css";

export const metadata: Metadata = { title: "Drill — MogMine" };
export const dynamic = "force-dynamic";

export default function ScenarioPage() {
  if (!drillEnabled()) notFound();
  return <ScenarioDrill first={drillDesk().next()} />;
}
