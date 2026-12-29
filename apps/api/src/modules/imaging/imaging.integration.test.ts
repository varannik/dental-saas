import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ImageReading, PatientImages, SystemRole } from '@dental/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SecretBox } from '../../platform/secret-box.js';
import { withClinic } from '../../platform/db.js';
import { buildServer } from '../../server.js';
import {
  accessToken,
  createClinic,
  createMember,
  startTestDatabase,
  type TestDatabase,
} from '../../testing/database.js';
import { fakeJpeg, fakePng } from '../../testing/images.js';
import { verifyChain } from '../audit/chain.js';
import { createDummyHash } from '../identity/passwords.js';
import { IdentityService } from '../identity/service.js';
import { ChallengeTokens, loadSigningKeys, TokenService } from '../identity/tokens.js';
import { ReaderFailure, type ReaderResult, type ReadingInput } from './readers/types.js';
import { FileImageStore } from './store.js';

/** ADR 0011: what an AI suggests is stored apart, and only after consent. */

let db: TestDatabase;
let app: FastifyInstance;
let tokens: TokenService;
let root = '';
const alpha: Record<string, string> = {};
const beta: Record<string, string> = {};
let patientId = '';

const sent: ReadingInput[] = [];
let respond: () => Promise<ReaderResult>;
const answer = (suggestions: unknown[], quality = 'good'): ReaderResult => ({
  model: 'scripted-1',
  promptVersion: 1,
  promptFingerprint: 'f',
  inputTokens: 10,
  outputTokens: 5,
  answer: { quality, suggestions },
});
const crown16 = {
  tooth: '16',
  code: 'crown',
  certainty: 'high',
  box: { left: 200, top: 100, right: 400, bottom: 300 },
  note: 'metal',
};

async function headers(role: SystemRole = 'assistant', clinic = alpha) {
  const token = await accessToken(tokens, {
    userId: clinic[role]!,
    clinicId: clinic.clinic!,
    role,
  });
  return { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() };
}

async function send(
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  options: {
    body?: Buffer | Record<string, unknown>;
    type?: string;
    role?: SystemRole;
    clinic?: Record<string, string>;
    key?: string;
  } = {}
) {
  const all = await headers(options.role, options.clinic);
  return app.inject({
    method,
    url,
    ...(options.body ? { payload: options.body } : {}),
    headers: {
      ...all,
      ...(options.key ? { 'idempotency-key': options.key } : {}),
      ...(options.type ? { 'content-type': options.type } : {}),
    },
  });
}

let serial = 0;
/** A different file each time, because the same one is refused. */
const newJpeg = () => Buffer.concat([fakeJpeg(2800, 1400), Buffer.from(String(serial++))]);

const upload = async (
  body: Buffer = newJpeg(),
  options: Parameters<typeof send>[2] & { imageId?: string; patient?: string } = {}
) => {
  const imageId = options.imageId ?? randomUUID();
  const response = await send(
    'PUT',
    `/v1/patients/${options.patient ?? patientId}/images/${imageId}?takenOn=2026-12-01`,
    { type: 'image/jpeg', ...options, body }
  );
  return { imageId, response };
};
const consent = (granted: boolean, purpose = 'ai_image_analysis') =>
  send('POST', `/v1/patients/${patientId}/consents`, { body: { purpose, granted } });
const read = (imageId: string, body: Buffer = fakeJpeg(2000, 1000), query = 'detailsHidden=true') =>
  send('POST', `/v1/images/${imageId}/readings?${query}`, { body, type: 'image/jpeg' });
const list = async (patient = patientId) =>
  (await send('GET', `/v1/patients/${patient}/images`)).json<PatientImages>();
const readingOf = async (imageId: string): Promise<ImageReading | null> =>
  (await list()).images.find((image) => image.id === imageId)!.reading;
const allowExternalAi = (allowed: boolean) =>
  db.owner.query(
    'UPDATE core.regulatory_profiles SET external_ai_allowed = $1, external_processing_allowed = $1',
    [allowed]
  );

beforeAll(async () => {
  db = await startTestDatabase();
  root = await mkdtemp(join(tmpdir(), 'images-'));
  alpha.clinic = await createClinic(db.owner, 'Alpha Dental');
  for (const role of ['dentist', 'assistant', 'receptionist'] as const) {
    alpha[role] = await createMember(db.owner, alpha.clinic, role);
  }
  beta.clinic = await createClinic(db.owner, 'Beta Dental');
  beta.assistant = await createMember(db.owner, beta.clinic, 'assistant');
  const keys = loadSigningKeys();
  tokens = new TokenService(keys, 600);
  const box = SecretBox.development();
  app = await buildServer({
    identity: {
      pool: db.pool,
      tokens,
      service: new IdentityService({
        pool: db.pool,
        tokens,
        challenges: new ChallengeTokens(keys),
        secrets: box,
        dummyHash: await createDummyHash(),
      }),
      cookie: { secure: false, sameSite: 'lax' },
      dataBox: box,
    },
    imaging: {
      store: new FileImageStore(root, box),
      choice: {
        reason: null,
        reader: {
          id: 'scripted',
          label: 'Scripted reader',
          external: true,
          read: (copy) => {
            sent.push(copy);
            return respond();
          },
        },
      },
    },
  });
  await app.ready();
  patientId = (
    await send('POST', '/v1/patients', {
      role: 'receptionist',
      body: { givenName: 'Ida', familyName: 'Image', birthDate: '1980-01-01', sex: 'female' },
    })
  ).json<{ id: string }>().id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.close();
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  sent.length = 0;
  respond = async () => answer([crown16]);
  await allowExternalAi(true);
});

describe('uploading', () => {
  it('stores an image and gives the same bytes back, to clinical staff only', async () => {
    const bytes = newJpeg();
    const { imageId, response } = await upload(bytes);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ width: 2800, height: 1400, takenOn: '2026-12-01' });
    const file = await send('GET', `/v1/images/${imageId}/file`);
    expect(file.rawPayload.equals(bytes)).toBe(true);
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(
      (await send('GET', `/v1/images/${imageId}/file`, { role: 'receptionist' })).statusCode
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: `/v1/images/${imageId}/file` })).statusCode
    ).toBe(401);
    const seen = await db.owner.query(
      `SELECT 1 FROM audit.access_log WHERE purpose = 'patient.image' AND patient_id = $1`,
      [patientId]
    );
    expect(seen.rowCount).toBe(1);
  });

  it('keeps clinics apart', async () => {
    const { imageId } = await upload();
    for (const [method, url] of [
      ['GET', `/v1/images/${imageId}/file`],
      ['GET', `/v1/patients/${patientId}/images`],
    ] as const) {
      expect((await send(method, url, { clinic: beta })).statusCode).toBe(404);
    }
    expect((await upload(newJpeg(), { clinic: beta })).response.statusCode).toBe(404);
    expect(
      (
        await send('POST', `/v1/images/${imageId}/remove`, {
          clinic: beta,
          body: { reason: 'mine' },
        })
      ).statusCode
    ).toBe(404);
  });

  it('refuses other files, wrong roles and repeats, and leaves no file behind', async () => {
    const files = async () => (await readdir(root, { recursive: true })).length;
    const bytes = newJpeg();
    await upload(bytes);
    const before = await files();
    expect((await upload(Buffer.from('%PDF-1.7 a document'))).response.statusCode).toBe(400);
    expect((await upload(fakePng(100, 50), { type: 'image/png' })).response.statusCode).toBe(400);
    expect((await upload(newJpeg(), { role: 'receptionist' })).response.statusCode).toBe(403);
    expect((await upload(newJpeg(), { type: 'application/dicom' })).response.statusCode).toBe(415);
    expect((await upload(bytes)).response.statusCode).toBe(422);
    const after = (await readdir(root, { recursive: true, withFileTypes: true })).filter((each) =>
      each.isFile()
    );
    const rows = await db.owner.query('SELECT 1 FROM clinical.images');
    expect(after).toHaveLength(rows.rowCount!);
    expect(await files()).toBeLessThanOrEqual(before + 2); // empty folders only
  });

  it('applies a retried upload once', async () => {
    const key = randomUUID();
    const imageId = randomUUID();
    const bytes = newJpeg();
    const first = await upload(bytes, { key, imageId });
    const second = await upload(bytes, { key, imageId });
    expect(second.response.statusCode).toBe(201);
    expect(second.response.headers['idempotent-replayed']).toBe('true');
    expect(second.response.json()).toEqual(first.response.json());
    expect((await send('GET', `/v1/images/${imageId}/file`)).rawPayload.equals(bytes)).toBe(true);
  });

  it('hides a removed image, which can then be uploaded to the right patient', async () => {
    const bytes = newJpeg();
    const { imageId } = await upload(bytes);
    const removed = await send('POST', `/v1/images/${imageId}/remove`, {
      body: { reason: 'Wrong patient' },
    });
    expect(removed.statusCode).toBe(200);
    expect((await send('GET', `/v1/images/${imageId}/file`)).statusCode).toBe(404);
    expect((await list()).images.map((image) => image.id)).not.toContain(imageId);
    expect((await upload(bytes)).response.statusCode).toBe(201);
  });
});

describe('reading with AI', () => {
  it('needs consent, and stops when it is withdrawn', async () => {
    const { imageId } = await upload();
    expect((await read(imageId)).statusCode).toBe(422);
    // Consent to training is not consent to analysis.
    await consent(true, 'ai_training');
    expect((await read(imageId)).statusCode).toBe(422);
    await consent(true);
    await consent(false);
    expect((await read(imageId)).statusCode).toBe(422);
    expect(sent).toHaveLength(0);
    expect((await list()).consents).toMatchObject({
      ai_image_analysis: { granted: false },
      ai_training: { granted: true },
    });
  });

  it('stores suggestions apart from findings and the chart', async () => {
    await consent(true);
    const { imageId } = await upload();
    respond = async () => answer([crown16, { ...crown16, tooth: '99' }]);
    const copy = fakeJpeg(2000, 1000);
    const response = await read(imageId, copy);
    expect(response.statusCode).toBe(202);
    await app.readingWorker!.idle();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.jpeg.equals(copy)).toBe(true);
    const reading = await readingOf(imageId);
    expect(reading).toMatchObject({
      status: 'done',
      reader: 'scripted',
      model: 'scripted-1',
      quality: 'good',
      suggestions: [{ tooth: '16', code: 'crown', certainty: 'high', note: 'metal' }],
    });
    expect(reading!.suggestions[0]!.box!.x).toBeCloseTo(0.1);
    for (const table of ['findings', 'chart_entries', 'diagnoses']) {
      expect((await db.owner.query(`SELECT 1 FROM clinical.${table}`)).rowCount).toBe(0);
    }
    expect((await read(imageId)).statusCode).toBe(422); // once is enough
    const chain = await withClinic(db.pool, alpha.clinic!, (client) =>
      verifyChain(client, alpha.clinic!)
    );
    expect(chain.ok).toBe(true);
  });

  it('refuses a copy that was not prepared', async () => {
    await consent(true);
    const { imageId } = await upload();
    const status = async (body: Buffer, query?: string) =>
      (await read(imageId, body, query)).statusCode;
    expect(await status(fakeJpeg(2000, 1000, { exif: 'Ida Image' }))).toBe(400);
    expect(await status(fakePng(2000, 1000))).toBe(400);
    expect(await status(fakeJpeg(2000, 1000), '')).toBe(400);
    expect(await status(fakeJpeg(4000, 2000))).toBe(422);
    expect(sent).toHaveLength(0);
  });

  it('sends nothing when the clinic does not allow outside AI', async () => {
    await consent(true);
    const { imageId } = await upload();
    await allowExternalAi(false);
    expect((await read(imageId)).statusCode).toBe(422);
    expect((await list()).reader).toEqual({
      available: false,
      label: 'Scripted reader',
      reason: 'clinic_forbids',
    });
    expect(sent).toHaveLength(0);
  });

  it('tries again later when the provider is busy, and gives up with a reason', async () => {
    await consent(true);
    const { imageId } = await upload();
    respond = async () => {
      throw new ReaderFailure('provider_unavailable', 'busy', true);
    };
    await read(imageId);
    const due = () =>
      db.owner.query(
        `UPDATE clinical.image_readings SET not_before = now() WHERE status = 'queued'`
      );
    await app.readingWorker!.idle();
    expect(await readingOf(imageId)).toMatchObject({ status: 'queued' });
    for (let attempt = 2; attempt <= 3; attempt++) {
      await due();
      app.readingWorker!.wake();
      await app.readingWorker!.idle();
    }
    expect(sent).toHaveLength(3);
    expect(await readingOf(imageId)).toMatchObject({
      status: 'failed',
      error: 'provider_unavailable',
    });
    // A failed reading can be asked for again.
    respond = async () => answer([], 'limited');
    expect((await read(imageId)).statusCode).toBe(202);
    await app.readingWorker!.idle();
    expect(await readingOf(imageId)).toMatchObject({ status: 'done', quality: 'limited' });
  });

  it('checks consent again before sending a waiting job', async () => {
    await consent(true);
    const { imageId } = await upload();
    respond = async () => {
      throw new ReaderFailure('provider_unavailable', 'busy', true);
    };
    await read(imageId);
    await app.readingWorker!.idle();
    await consent(false);
    await db.owner.query(
      `UPDATE clinical.image_readings SET not_before = now() WHERE status = 'queued'`
    );
    app.readingWorker!.wake();
    await app.readingWorker!.idle();
    expect(sent).toHaveLength(1);
    expect(await readingOf(imageId)).toMatchObject({ status: 'failed', error: 'not_allowed' });
  });

  it('keeps finished readings and suggestions as they are', async () => {
    const change = (sql: string) => db.owner.query(sql);
    await expect(change(`UPDATE clinical.image_suggestions SET tooth = '11'`)).rejects.toThrow();
    await expect(
      change(`UPDATE clinical.image_readings SET quality = 'good' WHERE status = 'done'`)
    ).rejects.toThrow();
    await expect(change('DELETE FROM clinical.images')).rejects.toThrow();
  });
});
