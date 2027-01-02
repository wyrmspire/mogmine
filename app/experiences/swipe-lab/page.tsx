import type { Metadata } from "next";
import { SwipeLab } from "@/components/SwipeLab";
import "./swipe-lab.css";

export const metadata: Metadata = { title: "Swipe Lab — MogMine" };

export default function SwipeLabPage() {
  return <SwipeLab />;
}
