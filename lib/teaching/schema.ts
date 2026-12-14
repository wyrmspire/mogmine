/**
 * MogMine Showmob Teaching Contract v1 — Schema & Block Types.
 * Private-only (visibility: "private"), schemaVersion: 1.
 */

import type { HeroDensity, SemanticTone } from "./tokens.ts";

export const TEACHING_SCHEMA_VERSION = 1 as const;
export const TEACHING_VISIBILITY = "private" as const;

export const TEACHING_BLOCK_TYPES = [
  "hero",
  "text",
  "note-callout",
  "stat-strip",
  "compact-table",
  "comparison",
  "steps",
  "annotated-figure",
  "exercise",
  "fill-in",
  "reveal",
  "choice",
  "checklist",
  "slideshow",
] as const;

export type TeachingBlockType = (typeof TEACHING_BLOCK_TYPES)[number];

export type ArtifactGrade =
  | "HOLDS"
  | "FAILED"
  | "UNTESTED"
  | "VERIFIED-CODE";

export type PictureClass =
  | "decision_time"
  | "retrospective"
  | "synthetic"
  | "schematic";

export interface BaseTeachingBlock {
  readonly id: string;
  readonly type: TeachingBlockType;
  readonly tone?: SemanticTone;
}

export interface HeroBlock extends BaseTeachingBlock {
  readonly type: "hero";
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly density?: HeroDensity;
}

export interface TextBlock extends BaseTeachingBlock {
  readonly type: "text";
  readonly heading?: string;
  readonly body: string;
}

export interface NoteCalloutBlock extends BaseTeachingBlock {
  readonly type: "note-callout";
  readonly title?: string;
  readonly body: string;
}

export interface StatStripItem {
  readonly label: string;
  readonly value: string;
  readonly tone?: SemanticTone;
  readonly hint?: string;
}

export interface StatStripBlock extends BaseTeachingBlock {
  readonly type: "stat-strip";
  readonly items: readonly StatStripItem[];
}

export interface CompactTableBlock extends BaseTeachingBlock {
  readonly type: "compact-table";
  readonly caption?: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface ComparisonSide {
  readonly label: string;
  readonly tone?: SemanticTone;
  readonly points: readonly string[];
}

export interface ComparisonBlock extends BaseTeachingBlock {
  readonly type: "comparison";
  readonly title?: string;
  readonly left: ComparisonSide;
  readonly right: ComparisonSide;
}

export interface StepItem {
  readonly title: string;
  readonly detail: string;
  readonly tone?: SemanticTone;
}

export interface StepsBlock extends BaseTeachingBlock {
  readonly type: "steps";
  readonly title?: string;
  readonly items: readonly StepItem[];
}

export interface FigureCallout {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly x?: number;
  readonly y?: number;
  readonly tone?: SemanticTone;
}

export interface AnnotatedFigureBlock extends BaseTeachingBlock {
  readonly type: "annotated-figure";
  readonly figureRef: string;
  readonly caption?: string;
  readonly pictureClass: PictureClass;
  readonly knownAt?: string;
  readonly outcomeHidden: boolean;
  readonly truthClass: string;
  readonly callouts: readonly FigureCallout[];
}

export interface ExerciseOption {
  readonly id: string;
  readonly label: string;
  readonly explanation?: string;
}

export interface ExerciseBlock extends BaseTeachingBlock {
  readonly type: "exercise";
  readonly prompt: string;
  readonly options: readonly ExerciseOption[];
  readonly correctOptionId: string;
  readonly workedAnswer: string;
  readonly workedAnswerHiddenByDefault: true;
}

export interface FillInBlock extends BaseTeachingBlock {
  readonly type: "fill-in";
  readonly prompt: string;
  readonly placeholder?: string;
  readonly minLength?: number;
}

export interface RevealBlock extends BaseTeachingBlock {
  readonly type: "reveal";
  readonly label: string;
  readonly body: string;
  readonly requiresCommitFrom?: string;
}

export interface ChoiceOption {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface ChoiceBlock extends BaseTeachingBlock {
  readonly type: "choice";
  readonly prompt: string;
  readonly options: readonly ChoiceOption[];
  readonly recommendedId?: string;
}

export interface ChecklistItem {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
}

export interface ChecklistBlock extends BaseTeachingBlock {
  readonly type: "checklist";
  readonly title?: string;
  readonly items: readonly ChecklistItem[];
}

export interface SlideItem {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly figureRef?: string;
  readonly tone?: SemanticTone;
}

export interface SlideshowBlock extends BaseTeachingBlock {
  readonly type: "slideshow";
  readonly title?: string;
  readonly slides: readonly SlideItem[];
}

export type TeachingBlock =
  | HeroBlock
  | TextBlock
  | NoteCalloutBlock
  | StatStripBlock
  | CompactTableBlock
  | ComparisonBlock
  | StepsBlock
  | AnnotatedFigureBlock
  | ExerciseBlock
  | FillInBlock
  | RevealBlock
  | ChoiceBlock
  | ChecklistBlock
  | SlideshowBlock;

export interface TeachingArtifact {
  readonly id: string;
  readonly schemaVersion: typeof TEACHING_SCHEMA_VERSION;
  readonly visibility: typeof TEACHING_VISIBILITY;
  readonly title: string;
  readonly summary: string;
  readonly grade: ArtifactGrade;
  readonly receiptRef?: string;
  readonly knownAt?: string;
  readonly blocks: readonly TeachingBlock[];
}
