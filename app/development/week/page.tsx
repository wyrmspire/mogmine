import { redirect } from "next/navigation";
import { currentWeekId } from "@/lib/development-progress";

export const dynamic = "force-dynamic";

export default function CurrentWeekPage() {
  redirect(`/development/week/${currentWeekId()}`);
}
