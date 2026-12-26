import type { Metadata } from "next";
import { AccountViewPicker } from "@/components/AccountViewPicker";
import { Suspense } from "react";
import { FeedScreen } from "@/components/FeedScreen";
import { SectionNav } from "@/components/SectionNav";

export const metadata: Metadata = { title: "Feed — MogMine" };

export default function FeedPage() {
  return <><SectionNav group="journal" /><AccountViewPicker /><Suspense><FeedScreen /></Suspense></>;
}
