import type { Metadata } from "next";
import { PracticeScreen } from "@/components/PracticeScreen";

export const metadata: Metadata = { title: "Practice — MogMine" };

export default function PracticePage() {
  return <PracticeScreen />;
}
