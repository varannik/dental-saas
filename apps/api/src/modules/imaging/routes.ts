import {
  consentRecord,
  imageAdd,
  imageRead,
  imageRemove,
  IMAGE_LIMITS,
  type ImageSuggestion,
  type PatientImages,
} from '@dental/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../platform/auth.js';
import { withClinic, type Pool } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import { recordAccess } from '../audit/chain.js';
import type { CommandBus, CommandOutcome } from '../commands/bus.js';
import { actorFrom, idempotencyKey, sendOutcome } from '../commands/http.js';
import type { TokenService } from '../identity/tokens.js';
import { hasMetadata, inspectImage, sha256Of } from './image-file.js';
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
import type { ImageRef, ImageStore } from './store.js';

/**
 * Images travel as the raw request body. A file is stored first and described by a command
 * second, so the record never points to a file that is not there. There are no public or signed
 * links: every download needs a signed-in user with the right to read clinical records.
 */

const uuid = z.string().uuid();
const patientParams = z.object({ id: uuid });
const uploadParams = z.object({ id: uuid, imageId: uuid });
const uploadQuery = z.object({ takenOn: z.iso.date().optional() });
const consentBody = z.object({ purpose: z.string(), granted: z.boolean() });
const removeBody = z.object({ reason: z.string() });
const readQuery = z.object({ detailsHidden: z.literal('true') });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new HttpProblem(400, 'validation_failed', 'The request is not valid.', {
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  });
}

const invalidImage = (message: string) =>
  new HttpProblem(400, 'validation_failed', message, { issues: [{ path: 'image', message }] });

function imageBody(request: FastifyRequest) {
  const bytes = request.body;
  const info = Buffer.isBuffer(bytes) ? inspectImage(bytes) : null;
  if (!info) throw invalidImage('Send a JPEG or PNG image.');
  return { bytes: bytes as Buffer, ...info };
}

export async function registerImagingRoutes(
  parent: FastifyInstance,
  options: {
    pool: Pool;
    bus: CommandBus;
    tokens: TokenService;
    store: ImageStore;
    choice: XrayReaderChoice;
    onReadingRequested: () => void;
  }
) {
  const { pool, bus, tokens, store, choice } = options;
  const signedIn = authenticate(tokens);
  const canRead = [signedIn, requirePermission('patient.read'), requirePermission('session.read')];
  // Before the body is read, so a stranger cannot make the server take in 20 MB.
  const canWrite = [signedIn, requirePermission('session.write')];

  /** Stores the file, runs the command, and takes the file back if the command is refused. */
  async function storeThen(
    ref: ImageRef,
    bytes: Buffer,
    run: () => Promise<CommandOutcome>
  ): Promise<CommandOutcome> {
    await store.put(ref, bytes);
    try {
      return await run();
    } catch (error) {
      const used = await withClinic(pool, ref.clinicId, (client) =>
        client.query(
          `SELECT 1 FROM clinical.images WHERE id = $1 AND sha256 = $2
           UNION ALL
           SELECT 1 FROM clinical.image_readings WHERE image_id = $1 AND copy_sha256 = $2`,
          [ref.imageId, ref.sha256]
        )
      ).catch(() => null);
      if (used?.rowCount === 0) await store.remove(ref);
      throw error;
    }
  }

  await parent.register(async (app) => {
    app.addContentTypeParser(
      ['image/jpeg', 'image/png'],
      { parseAs: 'buffer' },
      (_request, body, done) => done(null, body)
    );

    app.get('/v1/patients/:id/images', { preHandler: canRead }, async (request) => {
      const { id } = parse(patientParams, request.params);
      const auth = request.auth!;
      return withClinic(pool, auth.clinicId, async (client): Promise<PatientImages> => {
        const found = await client.query('SELECT 1 FROM clinical.patients WHERE id = $1', [id]);
        if (!found.rowCount) throw new HttpProblem(404, 'not_found', 'Patient not found.');
        await recordAccess(client, {
          clinicId: auth.clinicId,
          actorId: auth.userId,
          patientId: id,
          purpose: 'patient.images',
          requestId: request.id,
        });
        const images = await client.query<ImageRow>(
          `SELECT ${IMAGE_COLUMNS} FROM clinical.images
           WHERE patient_id = $1 AND removed_at IS NULL ORDER BY uploaded_at DESC, id DESC`,
          [id]
        );
        const readings = await client.query<ReadingRow>(
          `SELECT DISTINCT ON (image_id) ${READING_COLUMNS} FROM clinical.image_readings
           WHERE image_id = ANY($1) ORDER BY image_id, requested_at DESC, id DESC`,
          [images.rows.map((row) => row.id)]
        );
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
          [readings.rows.map((row) => row.id)]
        );
        const suggestionsOf = (readingId: string): ImageSuggestion[] =>
          suggestions.rows
            .filter((row) => row.reading_id === readingId)
            .map(({ id, tooth, code, certainty, note, ...box }) => ({
              id,
              tooth,
              code,
              certainty,
              box:
                box.box_x === null
                  ? null
                  : {
                      x: box.box_x,
                      y: box.box_y!,
                      width: box.box_width!,
                      height: box.box_height!,
                    },
              note,
            }));
        return {
          images: images.rows.map((row) => {
            const reading = readings.rows.find((each) => each.image_id === row.id);
            return toImage(row, reading ? toReading(reading, suggestionsOf(reading.id)) : null);
          }),
          consents: await readConsents(client, id),
          reader: await readerStatus(client, auth.clinicId, choice),
        };
      });
    });

    app.get('/v1/images/:id/file', { preHandler: canRead }, async (request, reply) => {
      const { id } = parse(patientParams, request.params);
      const auth = request.auth!;
      const image = await withClinic(pool, auth.clinicId, async (client) => {
        const { rows } = await client.query<ImageRow>(
          `SELECT ${IMAGE_COLUMNS} FROM clinical.images WHERE id = $1 AND removed_at IS NULL`,
          [id]
        );
        if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Image not found.');
        await recordAccess(client, {
          clinicId: auth.clinicId,
          actorId: auth.userId,
          patientId: rows[0].patient_id,
          purpose: 'patient.image',
          requestId: request.id,
        });
        return rows[0];
      });
      const bytes = await store.get({
        clinicId: auth.clinicId,
        imageId: image.id,
        sha256: image.sha256,
      });
      if (!bytes) throw new HttpProblem(404, 'not_found', 'The image file is missing.');
      return reply
        .type(image.content_type)
        .header('cache-control', 'private, no-store')
        .header('content-disposition', 'inline')
        .send(bytes);
    });

    app.put(
      '/v1/patients/:id/images/:imageId',
      { onRequest: canWrite, bodyLimit: IMAGE_LIMITS.originalBytes },
      async (request, reply) => {
        const { id, imageId } = parse(uploadParams, request.params);
        const { takenOn } = parse(uploadQuery, request.query);
        const key = idempotencyKey(request);
        const { bytes, contentType, width, height } = imageBody(request);
        const actor = actorFrom(request);
        const sha256 = sha256Of(bytes);
        const known = await withClinic(pool, actor.clinicId, (client) =>
          client.query('SELECT 1 FROM clinical.patients WHERE id = $1', [id])
        );
        if (!known.rowCount) throw new HttpProblem(404, 'not_found', 'Patient not found.');
        const outcome = await storeThen({ clinicId: actor.clinicId, imageId, sha256 }, bytes, () =>
          bus.execute(
            {
              type: imageAdd.type,
              payload: {
                patientId: id,
                imageId,
                kind: 'opg',
                contentType,
                width,
                height,
                byteSize: bytes.length,
                sha256,
                ...(takenOn ? { takenOn } : {}),
              },
              idempotencyKey: key,
              source: 'gui',
            },
            actor
          )
        );
        reply.status(201);
        return sendOutcome(reply, outcome);
      }
    );

    /** The body is the copy for the AI: drawn anew in the browser, with details covered. */
    app.post(
      '/v1/images/:id/readings',
      {
        onRequest: canWrite,
        bodyLimit: IMAGE_LIMITS.copyBytes,
        // Each reading costs money.
        config: { rateLimit: { max: 60, timeWindow: '1 hour' } },
      },
      async (request, reply) => {
        const { id } = parse(patientParams, request.params);
        parse(readQuery, request.query);
        const key = idempotencyKey(request);
        const { bytes, contentType, width, height } = imageBody(request);
        if (contentType !== 'image/jpeg' || hasMetadata(bytes)) {
          throw invalidImage('Send a JPEG copy without metadata.');
        }
        const actor = actorFrom(request);
        const sha256 = sha256Of(bytes);
        const known = await withClinic(pool, actor.clinicId, (client) =>
          client.query('SELECT 1 FROM clinical.images WHERE id = $1 AND removed_at IS NULL', [id])
        );
        if (!known.rowCount) throw new HttpProblem(404, 'not_found', 'Image not found.');
        const outcome = await storeThen(
          { clinicId: actor.clinicId, imageId: id, sha256 },
          bytes,
          () =>
            bus.execute(
              {
                type: imageRead.type,
                payload: {
                  imageId: id,
                  copySha256: sha256,
                  copyWidth: width,
                  copyHeight: height,
                  detailsHidden: true,
                },
                idempotencyKey: key,
                source: 'gui',
              },
              actor
            )
        );
        options.onReadingRequested();
        reply.status(202);
        return sendOutcome(reply, outcome);
      }
    );

    app.post('/v1/images/:id/remove', { preHandler: signedIn }, async (request, reply) => {
      const { id } = parse(patientParams, request.params);
      const { reason } = parse(removeBody, request.body);
      return sendOutcome(
        reply,
        await bus.execute(
          {
            type: imageRemove.type,
            payload: { imageId: id, reason },
            idempotencyKey: idempotencyKey(request),
            source: 'gui',
          },
          actorFrom(request)
        )
      );
    });

    app.post('/v1/patients/:id/consents', { preHandler: signedIn }, async (request, reply) => {
      const { id } = parse(patientParams, request.params);
      const outcome = await bus.execute(
        {
          type: consentRecord.type,
          payload: { ...parse(consentBody, request.body), patientId: id },
          idempotencyKey: idempotencyKey(request),
          source: 'gui',
        },
        actorFrom(request)
      );
      reply.status(201);
      return sendOutcome(reply, outcome);
    });
  });
}
