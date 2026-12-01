import "../development.css";
import { SectionNav } from "@/components/SectionNav";

export default function DevelopmentLayout({ children }: { children: React.ReactNode }) {
  return <><SectionNav group="review" />{children}</>;
}
