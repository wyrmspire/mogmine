import type { Metadata } from "next";
import { FIRST_OBSTACLE_LESSON } from "@/lib/lessons/first-obstacle-r";

export const metadata: Metadata = { title: "Lesson: SL bigger than TP — MogMine" };

// Visual lesson from a real research finding (MogBridge D-093/D-101) and
// Chris's own question 2026-12-15. Pictures are frozen Home Run specimens;
// this page adds no renderer and no market math.
export default function FirstObstacleLessonPage() {
  const lesson = FIRST_OBSTACLE_LESSON;
  return (
    <main className="page" style={{ maxWidth: 980, margin: "0 auto", padding: 16 }}>
      <h1>{lesson.question}</h1>
      <p>{lesson.answer}</p>
      {lesson.specimens.map((s) => (
        <section key={s.id} style={{ margin: "24px 0" }}>
          <h2>{s.title}</h2>
          <p>
            Stop {s.stopPoints}pt · first obstacle {s.firstObstacleR.toFixed(2)}R ·
            destination {s.destinationR.toFixed(2)}R
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={s.image} alt={s.title} style={{ width: "100%", height: "auto" }} />
          <p>{s.read}</p>
        </section>
      ))}
      <p>
        <strong>{lesson.rule}</strong>
      </p>
      <p style={{ opacity: 0.7 }}>{lesson.provenance}</p>
    </main>
  );
}
