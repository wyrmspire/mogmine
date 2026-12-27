import type { Metadata } from "next";
import { AccountViewPicker } from "@/components/AccountViewPicker";
import { PlaybookBinder } from "@/components/PlaybookBinder";

export const metadata: Metadata = { title: "Playbooks — MogMine" };

export default function PlaybooksPage() {
  return <><AccountViewPicker /><PlaybookBinder /></>;
}
