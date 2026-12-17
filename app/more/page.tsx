import type { Metadata } from "next";
import { MoreScreen } from "@/components/MoreScreen";

export const metadata: Metadata = { title: "Rooms and library — MogMine" };

export default function MorePage() {
  return <MoreScreen />;
}
