import type { Metadata } from "next";
import { JournalScreen } from "@/components/JournalScreen";
import "../journal.css";

export const metadata: Metadata = { title: "Journal — MogMine" };
export default function JournalPage() { return <JournalScreen />; }
