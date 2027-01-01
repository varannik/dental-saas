import {
  fitsImageLimits,
  opgRequestAttach,
  opgRequestClose,
  opgRequestPurge,
  opgRequestSubmit,
  SITE_IMAGE_BYTES,
  siteOpgForm,
  type OpgRequest,
  type OpgRequestList,
  type SiteStatus,
} from '@dental/contracts';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authenticate, requirePermission } from '../../platform/auth.js';
import { withClinic, type Pool } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import type { SecretBox } from '../../platform/secret-box.js';
import { recordAccess } from '../audit/chain.js';
import type { Actor, CommandBus } from '../commands/bus.js';
import { actorFrom, idempotencyKey, sendOutcome } from '../commands/http.js';
import type { TokenService } from '../identity/tokens.js';
import { inspectImage, sha256Of } from '../imaging/image-file.js';
import type { ImageStore } from '../imaging/store.js';
import { OPG_REQUEST_COLUMNS, type OpgRequestRow } from './commands.js';

/**
 * The public website's form (no sign-in) and the clinic's inbox for it. Visitors can only send:
 * no public route gives back anything that was sent.
 */

export interface SiteOptions {
  /** The clinic that the website belongs to. */
  clinicId: string;
  retentionDays: number;
}

const PURGE_EVERY_MS = 60 * 60 * 1000;
const idParams = z.object({ id: z.string().uuid() });
const attachBody = z.object({ patientId: z.string().uuid() });

const invalid = (path: string, message: string) =>
  new HttpProblem(400, 'validation_failed', message, { issues: [{ path, message }] });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw invalid(issue.path.join('.'), issue.message);
}

interface Contact {
  phone: string;
  nationalId?: string;
}

export async function registerSiteRoutes(
  parent: FastifyInstance,
  options: {
    pool: Pool;
    bus: CommandBus;
    tokens: TokenService;
    secrets: SecretBox;
    store: ImageStore;
    site?: SiteOptions;
  }
) {
  const { pool, bus, tokens, secrets, store, site } = options;

  const clinicExists = async (clinicId: string) =>
    withClinic(pool, clinicId, async (client) => {
      const { rowCount } = await client.query('SELECT 1 FROM core.clinics WHERE id = $1', [
        clinicId,
      ]);
      return rowCount === 1;
    });

  /** No address: a visitor's is not needed, and the audit log is never deleted. */
  const systemActor = (clinicId: string, requestId?: string): Actor => ({
    userId: null,
    clinicId,
    permissions: ['site.intake'],
    requestId,
  });

  parent.get('/v1/site', async (_request, reply): Promise<SiteStatus> => {
    reply.header('cache-control', 'no-store');
    return site && (await clinicExists(site.clinicId))
      ? { open: true, retentionDays: site.retentionDays }
      : { open: false };
  });

  await parent.register(async (app) => {
    app.addContentTypeParser(
      'multipart/form-data',
      { parseAs: 'buffer' },
      (request, body, done) => {
        new Response(new Uint8Array(body as Buffer), {
          headers: { 'content-type': request.headers['content-type']! },
        })
          .formData()
          .then(
            (form) => done(null, form),
            () => done(invalid('', 'The form could not be read.'))
          );
      }
    );

    app.post(
      '/v1/site/opg-requests',
      {
        bodyLimit: SITE_IMAGE_BYTES + 64 * 1024,
        config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
        // Before the body is read.
        onRequest: async () => {
          if (!site || !(await clinicExists(site.clinicId))) {
            throw new HttpProblem(404, 'not_found', 'Online requests are closed.');
          }
        },
      },
      async (request, reply) => {
        const { clinicId, retentionDays } = site!;
        if (!(request.body instanceof FormData)) throw invalid('', 'Send a form.');
        const { image: file, ...fields } = Object.fromEntries(request.body);
        const form = parse(siteOpgForm, fields);

        let image: { bytes: Buffer; about: NonNullable<ReturnType<typeof inspectImage>> } | null =
          null;
        if (form.kind === 'upload') {
          const bytes = file instanceof Blob ? Buffer.from(await file.arrayBuffer()) : null;
          const about = bytes && bytes.length <= SITE_IMAGE_BYTES ? inspectImage(bytes) : null;
          if (!bytes || !about) throw invalid('image', 'Send a JPEG or PNG image of up to 8 MB.');
          if (!fitsImageLimits(about.width, about.height)) {
            throw invalid('image', 'The image is too small or too large.');
          }
          image = { bytes, about };
        } else if (file !== undefined) {
          throw invalid('image', 'A request for an OPG has no image.');
        }

        const received = () =>
          withClinic(pool, clinicId, async (client) => {
            const { rowCount } = await client.query(
              'SELECT 1 FROM clinical.opg_requests WHERE id = $1',
              [form.id]
            );
            return rowCount === 1;
          });
        reply.status(201);
        // The visitor's browser lost our answer and sent the form again.
        if (await received()) return { received: true };

        const contact: Contact = {
          phone: form.phone,
          ...(form.kind === 'request' ? { nationalId: form.nationalId } : {}),
        };
        const sha256 = image ? sha256Of(image.bytes) : '';
        const ref = { clinicId, imageId: form.id, sha256 };
        if (image) await store.put(ref, image.bytes);
        try {
          await bus.execute(
            {
              type: opgRequestSubmit.type,
              payload: {
                requestId: form.id,
                kind: form.kind,
                locale: form.locale,
                consentVersion: form.consent,
                retentionDays,
                contactEncrypted: secrets.encrypt(JSON.stringify(contact)),
                phoneIndex: secrets.index(`phone:${form.phone}`),
                ...(image
                  ? { image: { ...image.about, byteSize: image.bytes.length, sha256 } }
                  : {}),
              },
              // A refusal is stored under its key, and the visitor may try again later.
              idempotencyKey: `opg-request:${randomUUID()}`,
              source: 'system',
            },
            systemActor(clinicId, request.id)
          );
        } catch (error) {
          // The same form sent twice at once: the first one counts.
          const stored = await received().catch(() => true);
          if (image && !stored) await store.remove(ref);
          if (stored && !(error instanceof HttpProblem)) return { received: true };
          throw error;
        }
        return { received: true };
      }
    );
  });

  const signedIn = authenticate(tokens);

  parent.get(
    '/v1/opg-requests',
    { preHandler: [signedIn, requirePermission('patient.write')] },
    async (request): Promise<OpgRequestList> => {
      const auth = request.auth!;
      return withClinic(pool, auth.clinicId, async (client) => {
        await recordAccess(client, {
          clinicId: auth.clinicId,
          actorId: auth.userId,
          purpose: 'site.requests',
          requestId: request.id,
        });
        const { rows } = await client.query<OpgRequestRow>(
          `SELECT ${OPG_REQUEST_COLUMNS} FROM clinical.opg_requests
           WHERE closed_at IS NULL AND expires_at > now() ORDER BY received_at, id LIMIT 200`
        );
        return { requests: rows.map((row) => toRequest(row, secrets)) };
      });
    }
  );

  // Receptionists call visitors back, but X-rays are clinical content.
  parent.get(
    '/v1/opg-requests/:id/file',
    {
      preHandler: [signedIn, requirePermission('patient.read'), requirePermission('session.read')],
    },
    async (request, reply) => {
      const { id } = parse(idParams, request.params);
      const auth = request.auth!;
      const row = await withClinic(pool, auth.clinicId, async (client) => {
        const { rows } = await client.query<OpgRequestRow>(
          `SELECT ${OPG_REQUEST_COLUMNS} FROM clinical.opg_requests
           WHERE id = $1 AND sha256 IS NOT NULL AND closed_at IS NULL AND expires_at > now()`,
          [id]
        );
        if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Image not found.');
        await recordAccess(client, {
          clinicId: auth.clinicId,
          actorId: auth.userId,
          purpose: 'site.request_image',
          requestId: request.id,
        });
        return rows[0];
      });
      const bytes = await store.get({
        clinicId: auth.clinicId,
        imageId: row.id,
        sha256: row.sha256!,
      });
      if (!bytes) throw new HttpProblem(404, 'not_found', 'The image file is missing.');
      return reply
        .type(row.content_type!)
        .header('cache-control', 'private, no-store')
        .header('content-disposition', 'inline')
        .send(bytes);
    }
  );

  parent.post('/v1/opg-requests/:id/close', { preHandler: signedIn }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    return sendOutcome(
      reply,
      await bus.execute(
        {
          type: opgRequestClose.type,
          payload: { requestId: id },
          idempotencyKey: idempotencyKey(request),
          source: 'gui',
        },
        actorFrom(request)
      )
    );
  });

  parent.post('/v1/opg-requests/:id/attach', { preHandler: signedIn }, async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const { patientId } = parse(attachBody, request.body);
    return sendOutcome(
      reply,
      await bus.execute(
        {
          type: opgRequestAttach.type,
          payload: { requestId: id, patientId },
          idempotencyKey: idempotencyKey(request),
          source: 'gui',
        },
        actorFrom(request)
      )
    );
  });

  if (!site) return;

  /** Keeps the promise of the consent text. Runs only when something has expired. */
  async function purge() {
    const expired = await withClinic(pool, site!.clinicId, (client) =>
      client.query('SELECT 1 FROM clinical.opg_requests WHERE expires_at <= now() LIMIT 1')
    );
    if (!expired.rowCount) return;
    await bus.execute(
      {
        type: opgRequestPurge.type,
        payload: {},
        idempotencyKey: `opg-request-purge:${randomUUID()}`,
        source: 'system',
      },
      systemActor(site!.clinicId)
    );
  }
  parent.decorate('purgeOpgRequests', purge);
  let timer: NodeJS.Timeout | undefined;
  const run = () =>
    purge().catch((error: unknown) =>
      parent.log.error({ err: error }, 'expired website requests could not be deleted')
    );
  parent.addHook('onReady', async () => {
    await run();
    timer = setInterval(() => void run(), PURGE_EVERY_MS);
    timer.unref();
  });
  parent.addHook('preClose', async () => clearInterval(timer));
}

function toRequest(row: OpgRequestRow, secrets: SecretBox): OpgRequest {
  const contact = JSON.parse(secrets.decrypt(row.contact_encrypted)) as Contact;
  return {
    id: row.id,
    kind: row.kind,
    phone: contact.phone,
    nationalId: contact.nationalId ?? null,
    locale: row.locale,
    image: row.sha256
      ? { contentType: row.content_type!, width: row.width!, height: row.height! }
      : null,
    receivedAt: row.received_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Present when the website has a clinic. */
    purgeOpgRequests?: () => Promise<void>;
  }
}
