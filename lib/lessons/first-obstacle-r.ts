// Lesson data: why the stop can be bigger than the take-profit that matters first.
// Numbers are read off the two frozen Home Run specimens (MogBridge zone-atlas,
// outcome hidden, pre-gate bars only) — not recomputed here, so the lesson can
// never drift from the pictures Chris judges.
export interface LessonSpecimen {
  id: string;
  title: string;
  image: string;
  entry: number;
  stopPoints: number;
  firstObstacleR: number;
  destinationR: number;
  read: string;
}

export const FIRST_OBSTACLE_LESSON = {
  question: "Why is the SL bigger than the TP?",
  answer:
    "It depends which take-profit you mean. The stop is set by the entry zone's far edge plus buffer. " +
    "The destination can be far away while the first obstacle sits close overhead. " +
    "If you take profit at the first obstacle, you may be risking more than you make. " +
    "That route only makes sense holding through the obstacle — say so before entry, or pass.",
  specimens: [
    {
      id: "2026-04-17e-long",
      title: "MES · 2026-04-17 evening gate · long",
      image: "/lessons/first-obstacle-2026-04-17e-long.svg",
      entry: 7081,
      stopPoints: 6.75,
      firstObstacleR: 0.56,
      destinationR: 2.09,
      read: "Risk 6.75pt to make about 3.8pt at the first obstacle. Bad shape as a take-the-obstacle trade; a hold-through home run or a pass.",
    },
    {
      id: "2026-08-11-long",
      title: "MES · 2026-08-11 morning gate · long",
      image: "/lessons/first-obstacle-2026-08-11-long.svg",
      entry: 7784.5,
      stopPoints: 10,
      firstObstacleR: 1.01,
      destinationR: 2.83,
      read: "First obstacle already pays about 1R, destination 2.83R. Taking the obstacle is a fair trade; holding is a choice, not a rescue.",
    },
  ] satisfies LessonSpecimen[],
  rule:
    "Headline number is R to the first obstacle, not R to the destination. Destination R flatters routes whose first decision point pays less than the stop risks.",
  provenance:
    "Specimens: MogBridge Home Run pictures (D-091/D-101), frozen at gate, outcome hidden. Research: first-obstacle R median 0.90 where present, destination overstates first decision by median 1.53R (D-093).",
} as const;
