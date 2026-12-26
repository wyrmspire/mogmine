import type { Metadata } from "next";
import { SwipeTrainer } from "@/components/SwipeTrainer";

export const metadata: Metadata = { title: "Place the trade — MogMine" };

export default function PlaceTradePage() {
  return <SwipeTrainer kind="place" />;
}
