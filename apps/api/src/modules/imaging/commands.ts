import {
  consentRecord,
  fitsReading,
  imageAdd,
  imageRead,
  imageRemove,
  type ConsentRecord,
  type ConsentState,
  type ImageAdd,
  type ImageRead,
  type ImageReading,
  type ImageRemove,
  type PatientImage,
} from '@dental/contracts';
import { uuidv7 } from '@dental/db';
import type { PoolClient } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import type { CommandBus, HandlerContext, HandlerOutcome } from '../commands/bus.js';
import {
  IMAGE_COLUMNS,
  readConsents,
  readerStatus,
  READING_COLUMNS,
  toImage,
  toReading,
  type ImageRow,
  type ReadingRow,
} from './model.js';
import type { XrayReaderChoice } from './readers/index.js';

/** Consent, images and requests to an AI reader. None of them touches findings or the chart. */

const refuse = (title: string) => new HttpProblem(422, 'domain_rule_violated', title);

async function activePatient(client: PoolClient, patientId: string): Promise<void> {
  const { rows } = await client.query<{ status: string }>(
    'SELECT status FROM clinical.patients WHERE id = $1 FOR SHARE',
    [patientId]
  );
  if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Patient not found.');
  if (rows[0].status !== 'active') throw refuse('The patient is archived. Restore them first.');
}

async function currentImage(client: PoolClient, imageId: string): Promise<ImageRow> {
  const { rows } = await client.query<ImageRow>(
    `SELECT ${IMAGE_COLUMNS} FROM clinical.images
     WHERE id = $1 AND removed_at IS NULL FOR UPDATE`,
    [imageId]
  );
  if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Image not found.');
  return rows[0];
}

async function recordConsent(
  { client, actor }: HandlerContext,
  payload: ConsentRecord
): Promise<HandlerOutcome<ConsentState & { patientId: string }>> {
  await activePatient(client, payload.patientId);
  const before = (await readConsents(client, payload.patientId))[payload.purpose];
  const id = uuidv7();
  const { rows } = await client.query<{ recorded_at: Date }>(
    `INSERT INTO clinical.consents (id, clinic_id, patient_id, purpose, granted, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING recorded_at`,
    [id, actor.clinicId, payload.patientId, payload.purpose, payload.granted, actor.userId]
  );
  return {
    result: {
      patientId: payload.patientId,
      granted: payload.granted,
      recordedAt: rows[0]!.recorded_at.toISOString(),
      recordedBy: actor.userId,
    },
    audit: [
      {
        action: consentRecord.type,
        entity: 'consent',
        entityId: id,
        before: before ? { granted: before.granted } : null,
        after: { ...payload },
      },
    ],
  };
}

async function addImage(
  { client, actor }: HandlerContext,
  payload: ImageAdd
): Promise<HandlerOutcome<PatientImage>> {
  await activePatient(client, payload.patientId);
  const { rows } = await client.query<ImageRow>(
    `INSERT INTO clinical.images
       (id, clinic_id, patient_id, kind, content_type, width, height, byte_size, sha256, taken_on,
        uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT DO NOTHING
     RETURNING ${IMAGE_COLUMNS}`,
    [
      payload.imageId,
      actor.clinicId,
      payload.patientId,
      payload.kind,
      payload.contentType,
      payload.width,
      payload.height,
      payload.byteSize,
      payload.sha256,
      payload.takenOn ?? null,
      actor.userId,
    ]
  );
  if (!rows[0]) throw refuse('This image was already uploaded.');
  return {
    result: toImage(rows[0]),
    audit: [
      {
        action: imageAdd.type,
        entity: 'image',
        entityId: payload.imageId,
        before: null,
        after: { ...payload },
      },
    ],
  };
}

async function removeImage(
  { client, actor }: HandlerContext,
  payload: ImageRemove
): Promise<HandlerOutcome<{ id: string; patientId: string }>> {
  const image = await currentImage(client, payload.imageId);
  const active = await client.query(
    `SELECT 1 FROM clinical.image_readings
     WHERE image_id = $1 AND status IN ('queued', 'running')`,
    [image.id]
  );
  if (active.rowCount) throw refuse('The image is being read. Wait until that has finished.');
  await client.query(
    `UPDATE clinical.images SET removed_at = now(), removed_by = $2, remove_reason = $3
     WHERE id = $1`,
    [image.id, actor.userId, payload.reason]
  );
  return {
    result: { id: image.id, patientId: image.patient_id },
    audit: [
      {
        action: imageRemove.type,
        entity: 'image',
        entityId: image.id,
        before: { removed: false },
        after: { removed: true, reason: payload.reason },
      },
    ],
  };
}

function requestReading(choice: XrayReaderChoice) {
  return async function request(
    { client, actor }: HandlerContext,
    payload: ImageRead
  ): Promise<HandlerOutcome<ImageReading & { patientId: string }>> {
    const image = await currentImage(client, payload.imageId);
    const status = await readerStatus(client, actor.clinicId, choice);
    if (!choice.reader || !status.available) {
      throw refuse(
        status.reason === 'clinic_forbids'
          ? 'This clinic does not allow patient data to go to an outside AI.'
          : 'No AI reader is set up on this server.'
      );
    }
    const consents = await readConsents(client, image.patient_id);
    if (!consents.ai_image_analysis?.granted) {
      throw refuse('The patient has not agreed to AI analysis of their images.');
    }
    if (!fitsReading(payload.copyWidth, payload.copyHeight)) {
      throw refuse('The copy is larger than the reader can see at its own size.');
    }
    const earlier = await client.query<{ status: string }>(
      `SELECT status FROM clinical.image_readings WHERE image_id = $1 AND status <> 'failed'`,
      [image.id]
    );
    if (earlier.rows[0]) {
      throw refuse(
        earlier.rows[0].status === 'done'
          ? 'This image has already been read.'
          : 'This image is already being read.'
      );
    }
    const { rows } = await client.query<ReadingRow>(
      `INSERT INTO clinical.image_readings
         (id, clinic_id, image_id, copy_sha256, copy_width, copy_height, requested_by, reader)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${READING_COLUMNS}`,
      [
        uuidv7(),
        actor.clinicId,
        image.id,
        payload.copySha256,
        payload.copyWidth,
        payload.copyHeight,
        actor.userId,
        choice.reader.id,
      ]
    );
    const row = rows[0]!;
    return {
      result: { ...toReading(row), patientId: image.patient_id },
      audit: [
        {
          action: imageRead.type,
          entity: 'image_reading',
          entityId: row.id,
          before: null,
          after: { ...payload, reader: row.reader, external: choice.reader.external },
        },
      ],
    };
  };
}

export function registerImagingCommands(bus: CommandBus, choice: XrayReaderChoice) {
  bus.register(consentRecord, recordConsent);
  bus.register(imageAdd, addImage);
  bus.register(imageRemove, removeImage);
  bus.register(imageRead, requestReading(choice));
}
