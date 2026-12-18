import type { Metadata } from "next";
import { EyeScreen } from "@/components/EyeScreen";
import "./eye.css";

export const metadata: Metadata = { title: "Eye — MogMine" };
export const dynamic = "force-dynamic";

// EYE (docs/47): the judgment journal. Agents submit questions, Chris
// answers here, agents read the answers back and post what changed.
// MogMine journals his trades; EYE journals his judgment.
export default function EyePage() {
  return <EyeScreen />;
}
