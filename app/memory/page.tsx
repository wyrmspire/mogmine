import type { Metadata } from "next";
import { MemoryScreen } from "@/components/memory/MemoryScreen";
import "./memory.css";

export const metadata: Metadata = { title: "Memory — MogMine" };
export default function MemoryPage() { return <MemoryScreen />; }
