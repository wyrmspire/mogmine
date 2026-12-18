import type { Metadata } from "next";
import { TeachingLesson } from "@/components/TeachingLesson";

export const metadata: Metadata = { title: "Teaching — MogMine" };

export default function TeachPage() {
  return <TeachingLesson />;
}
