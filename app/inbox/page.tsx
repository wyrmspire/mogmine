import type { Metadata } from "next";
import { InboxScreen } from "@/components/InboxScreen";

export const metadata: Metadata = { title: "Agent inbox — MogMine" };

export default function InboxPage() {
  return <InboxScreen />;
}
