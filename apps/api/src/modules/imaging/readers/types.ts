import {
  CERTAINTIES,
  IMAGE_QUALITIES,
  isValidFdi,
  MAX_TIP,
  TOOTH_LEVELS,
  XRAY_FINDING_CODES,
  type ImageBox,
  type ImageSuggestion,
  type LearningCount,
  type PositionSuggestion,
  type ReadingError,
} from '@dental/contracts';
import { z } from 'zod';

/** An image reader: the adapter that every X-ray AI sits behind (ADR 0011). */
export interface XrayReader {
  /** Stored with each reading. */
  readonly id: string;
  /** Shown to staff. */
  readonly label: string;
  /** The image leaves the clinic's own server, so the clinic must allow external AI. */
  readonly external: boolean;
  read(copy: ReadingInput, signal: AbortSignal): Promise<ReaderResult>;
}

export interface ReadingInput {
  /** A JPEG without patient details, small enough for the reader to see at its own size. */
  jpeg: Buffer;
  width: number;
  height: number;
  /** Earlier X-rays with the answer a dentist agreed to, for readers that can use them. */
  examples: ReadingExample[];
  /** What dentists of this clinic changed in earlier drafts. */
  lessons: LearningCount[];
}

export interface ReadingExample {
  jpeg: Buffer;
  width: number;
  height: number;
  answer: ReaderAnswer;
}

export interface ReaderResult {
  /** The model that answered, which can differ from the one asked. */
  model: string;
  promptVersion: number | null;
  promptFingerprint: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Checked with checkAnswer, whichever adapter it came from. */
  answer: unknown;
}

/** A failure with a reason staff can act on. `retry` means that waiting may help. */
export class ReaderFailure extends Error {
  constructor(
    readonly reason: ReadingError,
    message: string,
    readonly retry = false
  ) {
    super(message);
    this.name = 'ReaderFailure';
  }
}

/** The answer every adapter returns. Positions are pixels of the image that was sent. */
export const answerSchema = z.object({
  quality: z.enum(IMAGE_QUALITIES),
  suggestions: z.array(
    z.object({
      tooth: z.string(),
      code: z.enum(XRAY_FINDING_CODES),
      certainty: z.enum(CERTAINTIES),
      box: z
        .object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() })
        .nullable(),
      note: z.string().nullable(),
    })
  ),
  positions: z.array(
    z.object({
      tooth: z.string(),
      tip: z.number(),
      level: z.enum(TOOTH_LEVELS),
      certainty: z.enum(CERTAINTIES),
    })
  ),
});

export type ReaderAnswer = z.infer<typeof answerSchema>;

export interface CheckedAnswer {
  quality: ReaderAnswer['quality'];
  suggestions: Omit<ImageSuggestion, 'id'>[];
  positions: Omit<PositionSuggestion, 'id'>[];
  dropped: number;
}

const MAX_NOTE = 300;

/** Keeps only what makes sense: real teeth, one of each finding, boxes inside the image. */
export function checkAnswer(answer: unknown, width: number, height: number): CheckedAnswer {
  const parsed = answerSchema.safeParse(answer);
  if (!parsed.success) throw new ReaderFailure('unusable_output', 'The answer has another shape.');
  const { quality, suggestions, positions } = parsed.data;
  const kept = new Map<string, Omit<ImageSuggestion, 'id'>>();
  const placed = new Map<string, Omit<PositionSuggestion, 'id'>>();
  if (quality !== 'unusable') {
    for (const each of suggestions) {
      const tooth = each.tooth.trim();
      const key = `${tooth} ${each.code}`;
      if (!isValidFdi(tooth) || kept.has(key)) continue;
      kept.set(key, {
        tooth,
        code: each.code,
        certainty: each.certainty,
        box: each.box ? toShares(each.box, width, height) : null,
        note: each.note?.trim().slice(0, MAX_NOTE) || null,
      });
    }
  }
  if (quality !== 'unusable') {
    for (const each of positions) {
      const tooth = each.tooth.trim();
      const tip = Math.round(Math.min(MAX_TIP, Math.max(-MAX_TIP, each.tip)));
      const straight = tip === 0 && each.level === 'in_line';
      if (!isValidFdi(tooth) || placed.has(tooth) || kept.has(`${tooth} missing`) || straight) {
        continue;
      }
      placed.set(tooth, { tooth, tip, level: each.level, certainty: each.certainty });
    }
  }
  return {
    quality,
    suggestions: [...kept.values()],
    positions: [...placed.values()],
    dropped: suggestions.length - kept.size + positions.length - placed.size,
  };
}

function toShares(
  box: { left: number; top: number; right: number; bottom: number },
  width: number,
  height: number
): ImageBox | null {
  const clamp = (value: number, limit: number) => Math.min(limit, Math.max(0, value)) / limit;
  const [left, right] = [clamp(box.left, width), clamp(box.right, width)];
  const [top, bottom] = [clamp(box.top, height), clamp(box.bottom, height)];
  if (![left, right, top, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    return null;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
