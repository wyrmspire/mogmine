import type { Metadata } from "next";
import { PracticeReviewStudio } from "@/components/PracticeReviewStudio";

export const metadata: Metadata = { title: "Practice review — MogMine" };

export default function PracticeReviewPage() {
  return <PracticeReviewStudio />;
}
