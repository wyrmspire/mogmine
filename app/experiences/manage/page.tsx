import type { Metadata } from "next";
import { ManageTrainer } from "@/components/ManageTrainer";

export const metadata: Metadata = { title: "Run the trade — MogMine" };

export default function ManageTradePage() {
  return <ManageTrainer />;
}
