import {
  imageAdd,
  opgRequestAttach,
  opgRequestClose,
  opgRequestPurge,
  opgRequestSubmit,
  type ImageAdd,
  type ImageType,
  type OpgRequestAttach,
  type OpgRequestClose,
  type OpgRequestKind,
  type OpgRequestSubmit,
  type PatientImage,
} from '@dental/contracts';
import type { PoolClient } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import type {
  CommandBus,
  CommandHandler,
  HandlerContext,
  HandlerOutcome,
} from '../commands/bus.js';
import type { ImageStore } from '../imaging/store.js';

/** Requests from the public website: received, then closed or added to a patient, then deleted. */

/** Per quarter of an hour. The route also limits each network address. */
const LIMITS = { clinic: 100, phone: 5 };

export interface OpgRequestRow {
  id: string;
  kind: OpgRequestKind;
  locale: 'fa' | 'en';
  contact_encrypted: string;
  received_at: Date;
  expires_at: Date;
  content_type: ImageType | null;
  width: number | null;
  height: number | null;
  byte_size: number | null;
  sha256: string | null;
}

export const OPG_REQUEST_COLUMNS = `id, kind, locale, contact_encrypted, received_at, expires_at,
  content_type, width, height, byte_size, sha256`;

const tooMany = () =>
  new HttpProblem(429, 'rate_limited', 'Too many requests. Try again in a few minutes.');

async function submit(
  { client, actor }: HandlerContext,
  payload: OpgRequestSubmit
): Promise<HandlerOutcome<{ id: string }>> {
  // One at a time per clinic, so that requests sent together cannot pass the limits together.
  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('opg_requests:' || $1, 0))`, [
    actor.clinicId,
  ]);
  const { rows } = await client.query<{ clinic: number; phone: number }>(
    `SELECT count(*)::int AS clinic, count(*) FILTER (WHERE phone_index = $1)::int AS phone
     FROM clinical.opg_requests WHERE received_at > now() - interval '15 minutes'`,
    [payload.phoneIndex]
  );
  if (rows[0]!.clinic >= LIMITS.clinic || rows[0]!.phone >= LIMITS.phone) throw tooMany();
  const { image } = payload;
  await client.query(
    `INSERT INTO clinical.opg_requests
       (id, clinic_id, kind, locale, contact_encrypted, phone_index, consent_version, expires_at,
        content_type, width, height, byte_size, sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8), $9, $10, $11, $12, $13)`,
    [
      payload.requestId,
      actor.clinicId,
      payload.kind,
      payload.locale,
      payload.contactEncrypted,
      payload.phoneIndex,
      payload.consentVersion,
      payload.retentionDays,
      image?.contentType ?? null,
      image?.width ?? null,
      image?.height ?? null,
      image?.byteSize ?? null,
      image?.sha256 ?? null,
    ]
  );
  return {
    result: { id: payload.requestId },
    audit: [
      {
        action: opgRequestSubmit.type,
        entity: 'opg_request',
        entityId: payload.requestId,
        before: null,
        after: { kind: payload.kind, consentVersion: payload.consentVersion },
      },
    ],
  };
}

async function openRequest(client: PoolClient, id: string): Promise<OpgRequestRow> {
  const { rows } = await client.query<OpgRequestRow>(
    `SELECT ${OPG_REQUEST_COLUMNS} FROM clinical.opg_requests
     WHERE id = $1 AND closed_at IS NULL AND expires_at > now() FOR UPDATE`,
    [id]
  );
  if (!rows[0]) throw new HttpProblem(404, 'not_found', 'This request is no longer on the list.');
  return rows[0];
}

const markClosed = (client: PoolClient, id: string, userId: string | null) =>
  client.query('UPDATE clinical.opg_requests SET closed_at = now(), closed_by = $2 WHERE id = $1', [
    id,
    userId,
  ]);

async function close(
  { client, actor }: HandlerContext,
  { requestId }: OpgRequestClose
): Promise<HandlerOutcome<{ id: string }>> {
  await openRequest(client, requestId);
  await markClosed(client, requestId, actor.userId);
  return {
    result: { id: requestId },
    audit: [
      {
        action: opgRequestClose.type,
        entity: 'opg_request',
        entityId: requestId,
        before: { closed: false },
        after: { closed: true },
      },
    ],
  };
}

function attachWith(bus: CommandBus) {
  return async (
    context: HandlerContext,
    { requestId, patientId }: OpgRequestAttach
  ): Promise<HandlerOutcome<PatientImage>> => {
    const request = await openRequest(context.client, requestId);
    if (!request.sha256) {
      throw new HttpProblem(422, 'domain_rule_violated', 'This request has no image.');
    }
    // The file is already stored under this id, so the patient's record simply takes it over.
    const addImage = bus.registered(imageAdd.type)!.handler as CommandHandler<
      ImageAdd,
      PatientImage
    >;
    const added = await addImage(context, {
      patientId,
      imageId: requestId,
      kind: 'opg',
      contentType: request.content_type!,
      width: request.width!,
      height: request.height!,
      byteSize: request.byte_size!,
      sha256: request.sha256,
    });
    await markClosed(context.client, requestId, context.actor.userId);
    return {
      result: added.result,
      audit: [
        ...added.audit,
        {
          action: opgRequestAttach.type,
          entity: 'opg_request',
          entityId: requestId,
          before: { closed: false },
          after: { closed: true, patientId },
        },
      ],
    };
  };
}

function purgeFrom(store: ImageStore) {
  return async ({
    client,
    actor,
  }: HandlerContext): Promise<HandlerOutcome<{ deleted: number }>> => {
    const { rows } = await client.query<{ id: string; sha256: string | null; kept: boolean }>(
      `SELECT id, sha256,
              EXISTS (SELECT 1 FROM clinical.images AS i WHERE i.id = r.id) AS kept
       FROM clinical.opg_requests AS r WHERE expires_at <= now() FOR UPDATE`
    );
    // Files first: if this stops halfway, the rows are still there and the next run finishes.
    for (const { id, sha256, kept } of rows) {
      if (sha256 && !kept) await store.remove({ clinicId: actor.clinicId, imageId: id, sha256 });
    }
    await client.query('DELETE FROM clinical.opg_requests WHERE id = ANY($1)', [
      rows.map((row) => row.id),
    ]);
    return {
      result: { deleted: rows.length },
      audit: rows.map((row) => ({
        action: opgRequestPurge.type,
        entity: 'opg_request',
        entityId: row.id,
        before: { expired: true },
        after: null,
      })),
    };
  };
}

export function registerSiteCommands(bus: CommandBus, store: ImageStore) {
  bus.register(opgRequestSubmit, submit);
  bus.register(opgRequestClose, close);
  bus.register(opgRequestAttach, attachWith(bus));
  bus.register(opgRequestPurge, purgeFrom(store));
}
