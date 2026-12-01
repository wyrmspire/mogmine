import type { Metadata } from "next";
import { WeekReviewScreen } from "@/components/development/WeekReviewScreen";

export const metadata: Metadata = { title: "Weekly review — MogMine" };

export default async function WeekReviewPage({ params }: { params: Promise<{ week: string }> }) {
  const { week } = await params;
  return <WeekReviewScreen week={week} />;
}
