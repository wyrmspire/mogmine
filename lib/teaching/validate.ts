/**
 * Fail-closed validator for MogMine Showmob Teaching Contract v1.
 * Returns exact JSONPath errors and rejects raw HTML/script injection,
 * raw hex tones, invalid provenance, and broken block references.
 */

import {
  TEACHING_BLOCK_TYPES,
  TEACHING_SCHEMA_VERSION,
  TEACHING_VISIBILITY,
  type ArtifactGrade,
  type PictureClass,
  type TeachingArtifact,
} from "./schema.ts";
import { SEMANTIC_TONES } from "./tokens.ts";

export interface ValidationError {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type ValidationResult =
  | { readonly ok: true; readonly artifact: TeachingArtifact }
  | { readonly ok: false; readonly errors: readonly ValidationError[] };

const VALID_GRADES: readonly ArtifactGrade[] = [
  "HOLDS",
  "FAILED",
  "UNTESTED",
  "VERIFIED-CODE",
];

const VALID_PICTURE_CLASSES: readonly PictureClass[] = [
  "decision_time",
  "retrospective",
  "synthetic",
  "schematic",
];

const UNSAFE_HTML_PATTERN =
  /<\s*script\b|<\s*iframe\b|\bonerror\s*=|javascript\s*:/i;

const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): boolean {
  if (!isNonEmptyString(value) || !ISO_DATE_PATTERN.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

function scanUnsafeStrings(
  value: unknown,
  path: string,
  errors: ValidationError[]
): void {
  if (typeof value === "string") {
    if (UNSAFE_HTML_PATTERN.test(value)) {
      errors.push({
        path,
        code: "UNSAFE_HTML_OR_SCRIPT",
        message: "Raw HTML/script injection patterns are forbidden.",
      });
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => scanUnsafeStrings(item, `${path}[${i}]`, errors));
    return;
  }
  if (isRecord(value)) {
    for (const [key, val] of Object.entries(value)) {
      scanUnsafeStrings(val, `${path}.${key}`, errors);
    }
  }
}

function validateTone(
  tone: unknown,
  path: string,
  errors: ValidationError[]
): void {
  if (tone === undefined) return;
  if (
    typeof tone !== "string" ||
    !(SEMANTIC_TONES as readonly string[]).includes(tone)
  ) {
    errors.push({
      path,
      code: "INVALID_TONE",
      message: `Tone must be one of ${SEMANTIC_TONES.join(", ")}; raw hex or custom values are rejected.`,
    });
  }
}

function validateBlock(
  block: Record<string, unknown>,
  path: string,
  earlierFillInIds: ReadonlySet<string>,
  errors: ValidationError[]
): void {
  const type = block.type;
  if (
    typeof type !== "string" ||
    !(TEACHING_BLOCK_TYPES as readonly string[]).includes(type)
  ) {
    errors.push({
      path: `${path}.type`,
      code: "INVALID_BLOCK_TYPE",
      message: `Unknown block type: ${String(type)}.`,
    });
    return;
  }

  validateTone(block.tone, `${path}.tone`, errors);

  if (type === "annotated-figure") {
    if (!isNonEmptyString(block.figureRef)) {
      errors.push({
        path: `${path}.figureRef`,
        code: "MISSING_FIGURE_REF",
        message: "annotated-figure requires a non-empty figureRef.",
      });
    }
    if (
      typeof block.pictureClass !== "string" ||
      !(VALID_PICTURE_CLASSES as readonly string[]).includes(block.pictureClass)
    ) {
      errors.push({
        path: `${path}.pictureClass`,
        code: "INVALID_PICTURE_CLASS",
        message: `pictureClass must be one of ${VALID_PICTURE_CLASSES.join(", ")}.`,
      });
    } else if (block.pictureClass === "decision_time") {
      if (block.outcomeHidden !== true) {
        errors.push({
          path: `${path}.outcomeHidden`,
          code: "DECISION_TIME_OUTCOME_EXPOSED",
          message:
            'decision_time annotated-figure must have outcomeHidden === true.',
        });
      }
      if (!isValidIsoDate(block.knownAt)) {
        errors.push({
          path: `${path}.knownAt`,
          code: "INVALID_KNOWN_AT",
          message:
            'decision_time annotated-figure requires a valid ISO-8601 knownAt.',
        });
      }
    }
    if (typeof block.outcomeHidden !== "boolean") {
      errors.push({
        path: `${path}.outcomeHidden`,
        code: "INVALID_OUTCOME_HIDDEN",
        message: "outcomeHidden must be a boolean.",
      });
    }
    if (!isNonEmptyString(block.truthClass)) {
      errors.push({
        path: `${path}.truthClass`,
        code: "MISSING_TRUTH_CLASS",
        message: "annotated-figure requires a non-empty truthClass.",
      });
    }
    if (!Array.isArray(block.callouts)) {
      errors.push({
        path: `${path}.callouts`,
        code: "INVALID_CALLOUTS",
        message: "annotated-figure callouts must be an array.",
      });
    } else {
      block.callouts.forEach((c, idx) => {
        if (isRecord(c)) {
          validateTone(c.tone, `${path}.callouts[${idx}].tone`, errors);
        }
      });
    }
  } else if (type === "exercise") {
    if (!isNonEmptyString(block.prompt)) {
      errors.push({
        path: `${path}.prompt`,
        code: "MISSING_PROMPT",
        message: "exercise requires a non-empty prompt.",
      });
    }
    if (!Array.isArray(block.options) || block.options.length === 0) {
      errors.push({
        path: `${path}.options`,
        code: "INVALID_OPTIONS",
        message: "exercise requires a non-empty options array.",
      });
    } else {
      const optionIds = new Set<string>();
      block.options.forEach((opt, idx) => {
        if (!isRecord(opt) || !isNonEmptyString(opt.id) || !isNonEmptyString(opt.label)) {
          errors.push({
            path: `${path}.options[${idx}]`,
            code: "INVALID_OPTION",
            message: "Each exercise option requires non-empty id and label.",
          });
        } else {
          optionIds.add(opt.id);
        }
      });
      if (
        !isNonEmptyString(block.correctOptionId) ||
        !optionIds.has(block.correctOptionId)
      ) {
        errors.push({
          path: `${path}.correctOptionId`,
          code: "INVALID_CORRECT_OPTION",
          message: "correctOptionId must match an id in exercise.options.",
        });
      }
    }
    if (block.workedAnswerHiddenByDefault !== true) {
      errors.push({
        path: `${path}.workedAnswerHiddenByDefault`,
        code: "WORKED_ANSWER_NOT_HIDDEN",
        message: "exercise.workedAnswerHiddenByDefault must be true.",
      });
    }
  } else if (type === "reveal") {
    if (block.requiresCommitFrom !== undefined) {
      if (
        !isNonEmptyString(block.requiresCommitFrom) ||
        !earlierFillInIds.has(block.requiresCommitFrom)
      ) {
        errors.push({
          path: `${path}.requiresCommitFrom`,
          code: "INVALID_COMMIT_REF",
          message:
            "reveal.requiresCommitFrom must reference an earlier fill-in block id.",
        });
      }
    }
  }
}

/**
 * Fail-closed validator for TeachingArtifact v1.
 */
export function validateTeachingArtifact(input: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [
        {
          path: "$",
          code: "INVALID_ROOT",
          message: "TeachingArtifact must be a JSON object.",
        },
      ],
    };
  }

  scanUnsafeStrings(input, "$", errors);

  if (input.schemaVersion !== TEACHING_SCHEMA_VERSION) {
    errors.push({
      path: "$.schemaVersion",
      code: "INVALID_SCHEMA_VERSION",
      message: `schemaVersion must be ${TEACHING_SCHEMA_VERSION}.`,
    });
  }

  if (input.visibility !== TEACHING_VISIBILITY) {
    errors.push({
      path: "$.visibility",
      code: "INVALID_VISIBILITY",
      message: `visibility must be "${TEACHING_VISIBILITY}".`,
    });
  }

  if (!isNonEmptyString(input.id)) {
    errors.push({
      path: "$.id",
      code: "MISSING_ID",
      message: "Artifact id must be a non-empty string.",
    });
  }

  if (!isNonEmptyString(input.title)) {
    errors.push({
      path: "$.title",
      code: "MISSING_TITLE",
      message: "Artifact title must be a non-empty string.",
    });
  }

  if (!isNonEmptyString(input.summary)) {
    errors.push({
      path: "$.summary",
      code: "MISSING_SUMMARY",
      message: "Artifact summary must be a non-empty string.",
    });
  }

  if (
    typeof input.grade !== "string" ||
    !(VALID_GRADES as readonly string[]).includes(input.grade)
  ) {
    errors.push({
      path: "$.grade",
      code: "INVALID_GRADE",
      message: `grade must be one of ${VALID_GRADES.join(", ")}.`,
    });
  } else if (input.grade === "HOLDS" && !isNonEmptyString(input.receiptRef)) {
    errors.push({
      path: "$.receiptRef",
      code: "MISSING_RECEIPT_REF",
      message: 'Artifacts with grade "HOLDS" require a non-empty receiptRef.',
    });
  }

  if (input.knownAt !== undefined && !isValidIsoDate(input.knownAt)) {
    errors.push({
      path: "$.knownAt",
      code: "INVALID_KNOWN_AT",
      message: "Artifact knownAt must be a valid ISO-8601 timestamp.",
    });
  }

  if (!Array.isArray(input.blocks)) {
    errors.push({
      path: "$.blocks",
      code: "INVALID_BLOCKS",
      message: "blocks must be an array.",
    });
  } else {
    const seenIds = new Set<string>();
    const earlierFillInIds = new Set<string>();

    input.blocks.forEach((rawBlock, index) => {
      const path = `$.blocks[${index}]`;
      if (!isRecord(rawBlock)) {
        errors.push({
          path,
          code: "INVALID_BLOCK",
          message: "Each block must be an object.",
        });
        return;
      }

      if (!isNonEmptyString(rawBlock.id)) {
        errors.push({
          path: `${path}.id`,
          code: "MISSING_BLOCK_ID",
          message: "Block id must be a non-empty string.",
        });
      } else if (seenIds.has(rawBlock.id)) {
        errors.push({
          path: `${path}.id`,
          code: "DUPLICATE_BLOCK_ID",
          message: `Duplicate block id "${rawBlock.id}".`,
        });
      } else {
        seenIds.add(rawBlock.id);
      }

      validateBlock(rawBlock, path, earlierFillInIds, errors);

      if (rawBlock.type === "fill-in" && isNonEmptyString(rawBlock.id)) {
        earlierFillInIds.add(rawBlock.id);
      }
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    artifact: input as unknown as TeachingArtifact,
  };
}
