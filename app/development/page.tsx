import type { Metadata } from "next";
import { DevelopmentScreen } from "@/components/development/DevelopmentScreen";

export const metadata: Metadata = { title: "Development — MogMine" };

export default function DevelopmentPage() {
  return <DevelopmentScreen />;
}
