import type { Surface } from './chart.js';
import type { FindingCode } from './findings.js';

/**
 * X-ray images and what an AI suggests about them (ADR 0011). A suggestion is never a finding:
 * it lives apart from the record until a dentist decides.
 */

export const IMAGE_KINDS = ['opg'] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

export const IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export const IMAGE_LIMITS = {
  originalBytes: 20 * 1024 * 1024,
  copyBytes: 7 * 1024 * 1024,
  minWidth: 600,
  minHeight: 300,
  maxSide: 12_000,
} as const;

/** Asked separately: agreeing to one never implies the other. */
export const CONSENT_PURPOSES = ['ai_image_analysis', 'ai_training'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export interface ConsentState {
  granted: boolean;
  recordedAt: string;
  recordedBy: string | null;
}

/** What a reader may suggest from a panoramic X-ray: only what such an image can show. */
export const XRAY_FINDING_CODES = [
  'missing',
  'impacted',
  'unerupted',
  'retained_root',
  'supernumerary',
  'implant',
  'crown',
  'pontic',
  'root_canal_treated',
  'post',
  'restoration',
  'caries',
  'periapical_lesion',
  'bone_loss',
  'bone_lesion',
  'watch',
] as const satisfies readonly FindingCode[];
export type XrayFindingCode = (typeof XRAY_FINDING_CODES)[number];

export const CERTAINTIES = ['low', 'medium', 'high'] as const;
export type Certainty = (typeof CERTAINTIES)[number];

export const IMAGE_QUALITIES = ['good', 'limited', 'unusable'] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

export type ReadingStatus = 'queued' | 'running' | 'done' | 'failed';

export const READING_ERRORS = [
  'provider_unavailable',
  'refused',
  'unusable_output',
  'not_configured',
  'not_allowed',
  'file_missing',
] as const;
export type ReadingError = (typeof READING_ERRORS)[number];

/** Shares of the image's width and height, from its top left corner. */
export interface ImageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageSuggestion {
  id: string;
  tooth: string;
  code: XrayFindingCode;
  certainty: Certainty;
  box: ImageBox | null;
  note: string | null;
}

/** How high a tooth stands next to its neighbours. */
export const TOOTH_LEVELS = ['above', 'in_line', 'below', 'buried'] as const;
export type ToothLevel = (typeof TOOTH_LEVELS)[number];

/** Degrees either way. */
export const MAX_TIP = 90;

/**
 * How a tooth stands in the 3D model. Read by eye from a flat image, so it is a rough picture
 * and never a measurement. A tooth without one stands straight and in line.
 */
export interface ToothPosition {
  tooth: string;
  /** Degrees. Positive when the crown leans towards the midline. */
  tip: number;
  level: ToothLevel;
  /** What a dentist changed by hand on the model. Its lean, when set there, is in `tip`. */
  adjusted?: Partial<ToothAdjustment> & {
    adjustedAt: string;
    adjustedBy: string | null;
  };
}

/** How a dentist can move and shape a tooth of the 3D model (ADR 0015). */
export interface ToothAdjustment {
  /** Degrees. Positive when the crown leans towards the midline. */
  tip: number;
  /** Degrees around the long axis. Positive when the outer side turns towards the midline. */
  turn: number;
  /** Millimetres of the model along the arch, towards the midline. */
  along: number;
  /** Millimetres outwards, to the lip or cheek. */
  out: number;
  /** Millimetres towards the bite. */
  rise: number;
  /** Per cent of the typical tooth. */
  crownWidth: number;
  crownHeight: number;
  rootLength: number;
}

/** The least and the most of each. */
export const ADJUSTMENT_LIMITS = {
  tip: [-MAX_TIP, MAX_TIP],
  turn: [-180, 180],
  along: [-10, 10],
  out: [-10, 10],
  rise: [-15, 8],
  crownWidth: [60, 140],
  crownHeight: [40, 140],
  rootLength: [40, 140],
} as const satisfies Record<keyof ToothAdjustment, readonly [number, number]>;

export interface PositionSuggestion extends ToothPosition {
  id: string;
  certainty: Certainty;
}

/** What the dentist did with a line of the AI's draft. */
export const REVIEW_DECISIONS = ['approved', 'corrected', 'rejected', 'added'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

export interface ReviewedFinding {
  id: string;
  decision: ReviewDecision;
  tooth: string;
  /** A dentist can record anything, also what no X-ray shows. */
  code: FindingCode;
  surfaces: Surface[];
  note: string | null;
  /** What the AI had drafted; null for one the dentist added. */
  suggested: { tooth: string; code: XrayFindingCode } | null;
}

export interface ReviewedPosition extends ToothPosition {
  id: string;
  decision: ReviewDecision;
  suggested: ToothPosition | null;
}

/** The finished 3D model of one X-ray, with every change to the AI's draft. */
export interface ImageReview {
  id: string;
  imageId: string;
  readingId: string | null;
  /** The visit that holds its findings. */
  sessionId: string | null;
  reviewedAt: string;
  reviewedBy: string | null;
  findings: ReviewedFinding[];
  positions: ReviewedPosition[];
}

export interface ImageReading {
  id: string;
  status: ReadingStatus;
  /** Who read it: the adapter and the exact model. */
  reader: string;
  model: string | null;
  quality: ImageQuality | null;
  error: ReadingError | null;
  requestedAt: string;
  finishedAt: string | null;
  suggestions: ImageSuggestion[];
  positions: PositionSuggestion[];
}

export interface PatientImage {
  id: string;
  kind: ImageKind;
  contentType: ImageType;
  width: number;
  height: number;
  /** YYYY-MM-DD, when known. */
  takenOn: string | null;
  uploadedAt: string;
  uploadedBy: string | null;
  /** The latest reading. */
  reading: ImageReading | null;
  /** Set once a dentist has finished the 3D model. */
  review: ImageReview | null;
}

export interface XrayReaderStatus {
  available: boolean;
  /** Shown to staff, such as "Anthropic Claude". */
  label: string | null;
  reason: 'manual' | 'not_configured' | 'clinic_forbids' | null;
}

/** GET /v1/patients/:id/images */
export interface PatientImages {
  images: PatientImage[];
  consents: Record<ConsentPurpose, ConsentState | null>;
  reader: XrayReaderStatus;
}

/** Counts of what dentists did with the AI's drafts, per kind of finding. */
export interface LearningCount {
  code: XrayFindingCode;
  approved: number;
  corrected: number;
  rejected: number;
  /** Found by the dentist, missed by the AI. */
  added: number;
}

/** GET /v1/learning */
export interface LearningOverview {
  /** Finished reviews in this clinic. */
  reviews: number;
  /** Reviews that may be sent along as examples: consent is still there and a copy exists. */
  examples: number;
  /** How many examples go with one reading. */
  examplesPerReading: number;
  findings: LearningCount[];
  /** Lines the dentist kept unchanged, out of all the AI drafted. */
  agreement: Record<'withExamples' | 'withoutExamples', { kept: number; drafted: number }>;
}

/** The largest image Claude 4.7 and later read without shrinking it. */
const READING_MAX_EDGE = 2576;
const READING_MAX_TILES = 4784;
const TILE = 28;

/** Whether an image reaches the reader at its own size, so positions need no conversion. */
export function fitsReading(width: number, height: number): boolean {
  const across = Math.ceil(width / TILE);
  const down = Math.ceil(height / TILE);
  return (
    across * TILE <= READING_MAX_EDGE &&
    down * TILE <= READING_MAX_EDGE &&
    across * down <= READING_MAX_TILES
  );
}

/** The largest size of the same shape that fits. The browser makes the copy at this size. */
export function readingSize(width: number, height: number): { width: number; height: number } {
  if (fitsReading(width, height)) return { width, height };
  const long = Math.max(width, height);
  let low = 1;
  let high = long;
  const at = (edge: number) => ({
    width: Math.max(1, Math.round((width * edge) / long)),
    height: Math.max(1, Math.round((height * edge) / long)),
  });
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    const size = at(middle);
    if (fitsReading(size.width, size.height)) low = middle;
    else high = middle;
  }
  return at(low);
}
