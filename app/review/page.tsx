import type { Metadata } from "next";
import { AccountViewPicker } from "@/components/AccountViewPicker";
import { ReviewScreen } from "@/components/ReviewScreen";
import { SectionNav } from "@/components/SectionNav";

export const metadata: Metadata = { title: "Review — MogMine" };

export default function ReviewPage() {
  return <><SectionNav group="review" /><AccountViewPicker /><ReviewScreen /></>;
}
