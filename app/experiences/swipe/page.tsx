import type { Metadata } from "next";
import { SwipeTrainer } from "@/components/SwipeTrainer";

export const metadata: Metadata = { title: "Swipe trainer — MogMine" };

export default function SwipeTrainerPage() {
  return <SwipeTrainer />;
}
