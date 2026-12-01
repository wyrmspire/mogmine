import type { Metadata } from "next";
import { MemoryScreen } from "@/components/memory/MemoryScreen";
import { SectionNav } from "@/components/SectionNav";
import "./memory.css";

export const metadata: Metadata = { title: "Memory — MogMine" };
export default function MemoryPage() { return <><SectionNav group="review" /><MemoryScreen /></>; }
