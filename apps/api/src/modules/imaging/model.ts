import {
  CONSENT_PURPOSES,
  type ConsentPurpose,
  type ConsentState,
  type ImageReading,
  type ImageSuggestion,
  type PatientImage,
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

export const toReading = (row: ReadingRow, suggestions: ImageSuggestion[] = []): ImageReading => ({
  id: row.id,
  status: row.status,
  reader: row.reader,
  model: row.model,
  quality: row.quality,
  error: row.error,
  requestedAt: row.requested_at.toISOString(),
  finishedAt: row.finished_at?.toISOString() ?? null,
  suggestions,
});

export const toImage = (row: ImageRow, reading: ImageReading | null = null): PatientImage => ({
  id: row.id,
  kind: row.kind,
  contentType: row.content_type,
  width: row.width,
  height: row.height,
  takenOn: row.taken_on,
  uploadedAt: row.uploaded_at.toISOString(),
  uploadedBy: row.uploaded_by,
  reading,
});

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
