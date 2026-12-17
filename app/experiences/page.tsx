import type { Metadata } from "next";
import { ExperiencesScreen } from "@/components/ExperiencesScreen";

export const metadata: Metadata = { title: "Experiences — MogMine" };

export default function ExperiencesPage() {
  return <ExperiencesScreen />;
}
