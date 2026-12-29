import {
  CONSENT_PURPOSES,
  type ConsentPurpose,
  type ConsentState,
  type ImageReading,
  type ImageReview,
  type ImageSuggestion,
  type PatientImage,
  type PositionSuggestion,
  type ReviewedFinding,
  type ReviewedPosition,
  type ToothPosition,
  type XrayReaderStatus,
} from '@dental/contracts';
import type { PoolClient } from '../../platform/db.js';
import type { XrayReaderChoice } from './readers/index.js';

export interface ImageRow {
  id: string;
  patient_id: string;
  kind: PatientImage['kind'];
  content_type: PatientImage['contentType'];
  width: number;
  height: number;
  sha256: string;
  taken_on: string | null;
  uploaded_at: Date;
  uploaded_by: string | null;
}

export const IMAGE_COLUMNS = `id, patient_id, kind, content_type, width, height, sha256, taken_on,
  uploaded_at, uploaded_by`;

export interface ReadingRow {
  id: string;
  image_id: string;
  status: ImageReading['status'];
  reader: string;
  model: string | null;
  quality: ImageReading['quality'];
  error: ImageReading['error'];
  requested_at: Date;
  finished_at: Date | null;
}

export const READING_COLUMNS =
  'id, image_id, status, reader, model, quality, error, requested_at, finished_at';

export const toReading = (
  row: ReadingRow,
  suggestions: ImageSuggestion[] = [],
  positions: PositionSuggestion[] = []
): ImageReading => ({
  id: row.id,
  status: row.status,
  reader: row.reader,
  model: row.model,
  quality: row.quality,
  error: row.error,
  requestedAt: row.requested_at.toISOString(),
  finishedAt: row.finished_at?.toISOString() ?? null,
  suggestions,
  positions,
});

export const toImage = (
  row: ImageRow,
  reading: ImageReading | null = null,
  review: ImageReview | null = null
): PatientImage => ({
  id: row.id,
  kind: row.kind,
  contentType: row.content_type,
  width: row.width,
  height: row.height,
  takenOn: row.taken_on,
  uploadedAt: row.uploaded_at.toISOString(),
  uploadedBy: row.uploaded_by,
  reading,
  review,
});

/** The latest reading of each image, with everything it suggests. */
export async function readReadings(
  client: PoolClient,
  imageIds: string[]
): Promise<{ imageId: string; reading: ImageReading }[]> {
  const readings = await client.query<ReadingRow>(
    `SELECT DISTINCT ON (image_id) ${READING_COLUMNS} FROM clinical.image_readings
     WHERE image_id = ANY($1) ORDER BY image_id, requested_at DESC, id DESC`,
    [imageIds]
  );
  const ids = readings.rows.map((row) => row.id);
  const suggestions = await client.query<
    Omit<ImageSuggestion, 'box'> & {
      reading_id: string;
      box_x: number | null;
      box_y: number | null;
      box_width: number | null;
      box_height: number | null;
    }
  >(
    `SELECT id, reading_id, tooth, code, certainty, box_x, box_y, box_width, box_height, note
     FROM clinical.image_suggestions WHERE reading_id = ANY($1) ORDER BY tooth, code`,
    [ids]
  );
  const positions = await client.query<PositionSuggestion & { reading_id: string }>(
    `SELECT id, reading_id, tooth, tip, level, certainty
     FROM clinical.image_position_suggestions WHERE reading_id = ANY($1) ORDER BY tooth`,
    [ids]
  );
  return readings.rows.map((row) => ({
    imageId: row.image_id,
    reading: toReading(
      row,
      suggestions.rows
        .filter((each) => each.reading_id === row.id)
        .map(({ id, tooth, code, certainty, note, ...box }) => ({
          id,
          tooth,
          code,
          certainty,
          box:
            box.box_x === null
              ? null
              : { x: box.box_x, y: box.box_y!, width: box.box_width!, height: box.box_height! },
          note,
        })),
      positions.rows
        .filter((each) => each.reading_id === row.id)
        .map(({ reading_id: _, ...position }) => position)
    ),
  }));
}

export async function readReviews(client: PoolClient, imageIds: string[]): Promise<ImageReview[]> {
  const reviews = await client.query<{
    id: string;
    image_id: string;
    reading_id: string | null;
    session_id: string | null;
    reviewed_at: Date;
    reviewed_by: string | null;
  }>(
    `SELECT id, image_id, reading_id, session_id, reviewed_at, reviewed_by
     FROM clinical.image_reviews WHERE image_id = ANY($1)`,
    [imageIds]
  );
  const ids = reviews.rows.map((row) => row.id);
  const findings = await client.query<ReviewedFinding & { review_id: string }>(
    `SELECT f.review_id, f.id, f.decision, f.tooth, f.code, f.surfaces, f.note,
            CASE WHEN s.id IS NOT NULL
                 THEN jsonb_build_object('tooth', s.tooth, 'code', s.code) END AS suggested
     FROM clinical.image_review_findings AS f
     LEFT JOIN clinical.image_suggestions AS s ON s.id = f.suggestion_id
     WHERE f.review_id = ANY($1) ORDER BY f.tooth, f.code`,
    [ids]
  );
  const positions = await client.query<ReviewedPosition & { review_id: string }>(
    `SELECT p.review_id, p.id, p.decision, p.tooth, p.tip, p.level,
            CASE WHEN s.id IS NOT NULL
                 THEN jsonb_build_object('tooth', s.tooth, 'tip', s.tip, 'level', s.level)
            END AS suggested
     FROM clinical.image_review_positions AS p
     LEFT JOIN clinical.image_position_suggestions AS s ON s.id = p.suggestion_id
     WHERE p.review_id = ANY($1) ORDER BY p.tooth`,
    [ids]
  );
  const of = <Row extends { review_id: string }>(rows: Row[], id: string) =>
    rows.filter((row) => row.review_id === id).map(({ review_id: _, ...rest }) => rest);
  return reviews.rows.map((row) => ({
    id: row.id,
    imageId: row.image_id,
    readingId: row.reading_id,
    sessionId: row.session_id,
    reviewedAt: row.reviewed_at.toISOString(),
    reviewedBy: row.reviewed_by,
    findings: of(findings.rows, row.id),
    positions: of(positions.rows, row.id),
  }));
}

/** How the patient's teeth stand, from the latest reviewed X-ray that was not removed. */
export async function readReviewedPositions(
  client: PoolClient,
  patientId: string
): Promise<(ToothPosition & { reviewed_at: Date })[]> {
  const { rows } = await client.query<ToothPosition & { reviewed_at: Date }>(
    `SELECT p.tooth, p.tip, p.level, r.reviewed_at
     FROM clinical.image_review_positions AS p JOIN clinical.image_reviews AS r ON r.id = p.review_id
     WHERE p.decision <> 'rejected' AND p.review_id = (
       SELECT v.id FROM clinical.image_reviews AS v
       JOIN clinical.images AS i ON i.id = v.image_id AND i.removed_at IS NULL
       WHERE v.patient_id = $1 ORDER BY v.seq DESC LIMIT 1
     ) ORDER BY p.tooth`,
    [patientId]
  );
  return rows;
}

/** The newest answer per purpose; null when the patient was never asked. */
export async function readConsents(
  client: PoolClient,
  patientId: string
): Promise<Record<ConsentPurpose, ConsentState | null>> {
  const { rows } = await client.query<{
    purpose: ConsentPurpose;
    granted: boolean;
    recorded_at: Date;
    recorded_by: string | null;
  }>(
    `SELECT DISTINCT ON (purpose) purpose, granted, recorded_at, recorded_by
     FROM clinical.consents WHERE patient_id = $1 ORDER BY purpose, seq DESC`,
    [patientId]
  );
  const consents = Object.fromEntries(CONSENT_PURPOSES.map((purpose) => [purpose, null])) as Record<
    ConsentPurpose,
    ConsentState | null
  >;
  for (const row of rows) {
    consents[row.purpose] = {
      granted: row.granted,
      recordedAt: row.recorded_at.toISOString(),
      recordedBy: row.recorded_by,
    };
  }
  return consents;
}

/** The clinic's regulatory profile decides whether patient data may go to an outside AI. */
export async function externalAiAllowed(client: PoolClient, clinicId: string): Promise<boolean> {
  const { rows } = await client.query<{ allowed: boolean }>(
    `SELECT p.external_ai_allowed AND p.external_processing_allowed AS allowed
     FROM core.clinics AS c JOIN core.regulatory_profiles AS p ON p.id = c.regulatory_profile_id
     WHERE c.id = $1`,
    [clinicId]
  );
  return rows[0]?.allowed ?? false;
}

export async function readerStatus(
  client: PoolClient,
  clinicId: string,
  { reader, reason }: XrayReaderChoice
): Promise<XrayReaderStatus> {
  if (!reader) return { available: false, label: null, reason };
  if (reader.external && !(await externalAiAllowed(client, clinicId))) {
    return { available: false, label: reader.label, reason: 'clinic_forbids' };
  }
  return { available: true, label: reader.label, reason: null };
}
