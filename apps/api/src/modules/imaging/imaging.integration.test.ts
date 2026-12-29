import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  DashboardResponse,
  ImageReading,
  ImageReview,
  LearningOverview,
  PatientChart,
  PatientImages,
  SystemRole,
} from '@dental/contracts';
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
const answer = (
  suggestions: unknown[],
  quality = 'good',
  positions: unknown[] = []
): ReaderResult => ({
  model: 'scripted-1',
  promptVersion: 1,
  promptFingerprint: 'f',
  inputTokens: 10,
  outputTokens: 5,
  answer: { quality, suggestions, positions },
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
      examplesPerReading: 2,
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

describe('the 3D model a dentist finishes', () => {
  const lean26 = { tooth: '26', tip: 20, level: 'in_line', certainty: 'medium' };
  const caries36 = { ...crown16, tooth: '36', code: 'caries', certainty: 'low' };
  let model: string;

  const review = (
    imageId: string,
    body: Record<string, unknown>,
    options: { role?: SystemRole; key?: string; clinic?: Record<string, string> } = {}
  ) =>
    send('POST', `/v1/images/${imageId}/review`, {
      role: 'dentist',
      ...options,
      body: { findings: [], positions: [], wholeMouthChecked: true, ...body },
    });
  // Different enough to pass the check for duplicates.
  const people = [
    'Abram Olsen',
    'Bettina Quist',
    'Carlos Ruiz',
    'Dina Winther',
    'Edvin Holm',
    'Freja Lund',
  ];
  const newPatient = async () => {
    const [givenName, familyName] = people[0]!.split(' ');
    const birthDate = `19${50 + people.length * 7}-0${people.length}-11`;
    people.shift();
    const response = await send('POST', '/v1/patients', {
      role: 'receptionist',
      body: { givenName, familyName, birthDate, sex: 'male' },
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: string }>().id;
  };
  const agree = async (patient: string, training = true) => {
    for (const purpose of ['ai_image_analysis', ...(training ? ['ai_training'] : [])]) {
      await send('POST', `/v1/patients/${patient}/consents`, { body: { purpose, granted: true } });
    }
  };
  /** An uploaded and read X-ray with its draft. */
  const drafted = async (
    patient: string,
    result = answer([crown16, caries36], 'good', [lean26])
  ) => {
    const { imageId } = await upload(newJpeg(), { patient });
    respond = async () => result;
    expect((await read(imageId)).statusCode).toBe(202);
    await app.readingWorker!.idle();
    const image = (await list(patient)).images.find((each) => each.id === imageId)!;
    return { imageId, reading: image.reading! };
  };
  const chart = async (patient: string) =>
    (await send('GET', `/v1/patients/${patient}/chart`)).json<PatientChart>();
  const learning = async (clinic = alpha) =>
    (await send('GET', '/v1/learning', { clinic })).json<LearningOverview>();

  it('puts the result in the record, and keeps what changed from the draft', async () => {
    model = await newPatient();
    await agree(model);
    const { imageId, reading } = await drafted(model);
    expect(reading.positions).toMatchObject([{ tooth: '26', tip: 20, level: 'in_line' }]);
    expect((await chart(model)).entries).toEqual([]);
    const [crown, caries] = reading.suggestions;
    const body = {
      readingId: reading.id,
      findings: [
        { suggestionId: crown!.id, tooth: '17', code: 'crown' },
        { suggestionId: caries!.id, rejected: true, tooth: '36', code: 'caries' },
        { tooth: '25', code: 'missing' },
        { tooth: '46', code: 'restoration', surfaces: ['O', 'D'], note: 'Amalgam' },
      ],
      positions: [
        { suggestionId: reading.positions[0]!.id, tooth: '26', tip: 30, level: 'in_line' },
        { tooth: '48', tip: 60, level: 'buried' },
      ],
    };
    const key = randomUUID();
    const response = await review(imageId, body, { key });
    expect(response.statusCode).toBe(201);
    const saved = response.json<ImageReview>();
    expect(saved.findings.map((each) => each.decision)).toEqual([
      'corrected',
      'rejected',
      'added',
      'added',
    ]);
    expect(saved.findings[0]!.suggested).toEqual({ tooth: '16', code: 'crown' });
    expect(saved.positions.map((each) => each.decision)).toEqual(['corrected', 'added']);

    // The profile shows the dentist's version, and nothing that was rejected.
    const { entries, positions } = await chart(model);
    expect(entries.map(({ tooth, surface, state }) => [tooth, surface, state])).toEqual([
      ['17', null, 'crown'],
      ['25', null, 'missing'],
      ['46', 'D', 'restoration'],
      ['46', 'O', 'restoration'],
    ]);
    expect(positions).toEqual([
      { tooth: '26', tip: 30, level: 'in_line' },
      { tooth: '48', tip: 60, level: 'buried' },
    ]);
    // Its own visit is closed and waits for a signature.
    const { sessions } = (await send('GET', `/v1/patients/${model}/sessions`)).json<{
      sessions: { id: string; status: string }[];
    }>();
    expect(sessions).toMatchObject([{ id: saved.sessionId, status: 'completed' }]);

    const listed = (await list(model)).images[0]!.review!;
    expect(listed.findings).toHaveLength(4);
    expect(listed.findings).toEqual(expect.arrayContaining(saved.findings));
    expect(listed.positions).toEqual(saved.positions);

    const again = await review(imageId, body, { key });
    expect(again.json()).toEqual(saved);
    expect((await review(imageId, body)).statusCode).toBe(422);
    expect((await read(imageId)).statusCode).toBe(422);
    const chain = await withClinic(db.pool, alpha.clinic!, (client) =>
      verifyChain(client, alpha.clinic!)
    );
    expect(chain.ok).toBe(true);
  });

  it('is for dentists, who must answer every suggestion and check the whole mouth', async () => {
    const patient = await newPatient();
    await agree(patient, false);
    const { imageId, reading } = await drafted(patient);
    const reject = (id: string, tooth: string, code: string) => ({
      suggestionId: id,
      rejected: true,
      tooth,
      code,
    });
    const [crown, caries] = reading.suggestions;
    const all = {
      readingId: reading.id,
      findings: [reject(crown!.id, '16', 'crown'), reject(caries!.id, '36', 'caries')],
      positions: [
        {
          suggestionId: reading.positions[0]!.id,
          rejected: true,
          tooth: '26',
          tip: 0,
          level: 'in_line',
        },
      ],
    };
    const status = async (...given: Parameters<typeof review>) =>
      (await review(...given)).statusCode;
    expect(await status(imageId, all, { role: 'assistant' })).toBe(403);
    expect(await status(imageId, { ...all, wholeMouthChecked: false })).toBe(400);
    expect(await status(imageId, { ...all, findings: all.findings.slice(1) })).toBe(422);
    expect(await status(imageId, { ...all, readingId: undefined })).toBe(422);
    expect(await status(imageId, { ...all, findings: [...all.findings, all.findings[0]!] })).toBe(
      422
    );
    const extra = (line: Record<string, unknown>) => ({
      ...all,
      findings: [...all.findings, line],
    });
    expect(await status(imageId, extra({ tooth: '46', code: 'caries' }))).toBe(400); // no surface
    expect(
      await status(imageId, {
        ...extra({ tooth: '46', code: 'missing' }),
        positions: [...all.positions, { tooth: '46', tip: 10, level: 'in_line' }],
      })
    ).toBe(400);
    expect((await list(patient)).images[0]!.review).toBeNull();
    // All rejected: a finished model, no findings and no empty visit.
    const done = await review(imageId, all);
    expect(done.json()).toMatchObject({ sessionId: null });
    expect(await chart(patient)).toEqual({ entries: [], positions: [] });
  });

  it('works without an AI, joins an open visit and repeats nothing', async () => {
    const patient = await newPatient();
    const session = (
      await send('POST', '/v1/sessions', { role: 'dentist', body: { patientId: patient } })
    ).json<{ id: string }>().id;
    const first = (await upload(newJpeg(), { patient })).imageId;
    const missing = { findings: [{ tooth: '18', code: 'missing' }] };
    expect((await review(first, missing)).json()).toMatchObject({
      readingId: null,
      sessionId: session,
    });
    const second = (await upload(newJpeg(), { patient })).imageId;
    expect((await review(second, missing)).statusCode).toBe(201);
    const recorded = await db.owner.query('SELECT 1 FROM clinical.findings WHERE patient_id = $1', [
      patient,
    ]);
    expect(recorded.rowCount).toBe(1);
    const still = await send('GET', `/v1/sessions/${session}`);
    expect(still.json()).toMatchObject({ status: 'open' });
  });

  it('takes any finding from the dentist, and loses none of those on one tooth', async () => {
    const patient = await newPatient();
    const { imageId } = await upload(newJpeg(), { patient });
    const line = (code: string, rest = {}) => ({ tooth: '46', code, ...rest });
    const both = [line('caries', { surfaces: ['O'] }), line('restoration', { surfaces: ['O'] })];
    expect((await review(imageId, { findings: [...both, line('missing')] })).statusCode).toBe(400);
    expect((await review(imageId, { findings: [line('other')] })).statusCode).toBe(400);
    const saved = await review(imageId, {
      findings: [...both, line('calculus'), line('periapical_lesion'), line('crown')],
    });
    expect(saved.statusCode).toBe(201);
    // Answered in the order they were sent.
    expect(saved.json<ImageReview>().findings.map((each) => each.code)).toEqual([
      'caries',
      'restoration',
      'calculus',
      'periapical_lesion',
      'crown',
    ]);
    expect((await chart(patient)).entries).toHaveLength(5);
  });

  it('sends checked X-rays along as examples, only while both consents stand', async () => {
    const patient = await newPatient();
    await agree(patient, false);
    sent.length = 0;
    const { imageId } = await drafted(patient);
    // Only the first patient agreed to training; the dentist's note stays here.
    expect(sent[0]!.examples).toHaveLength(1);
    expect(sent[0]!.examples[0]!.answer).toEqual({
      quality: 'good',
      suggestions: [
        { tooth: '17', code: 'crown', certainty: 'high', box: crown16.box, note: null },
        { tooth: '25', code: 'missing', certainty: 'high', box: null, note: null },
        { tooth: '46', code: 'restoration', certainty: 'high', box: null, note: null },
      ],
      positions: [
        { tooth: '26', tip: 30, level: 'in_line', certainty: 'high' },
        { tooth: '48', tip: 60, level: 'buried', certainty: 'high' },
      ],
    });
    expect(JSON.stringify(sent[0]!.examples[0]!.answer)).not.toContain('Amalgam');
    const used = await db.owner.query<{ count: number }>(
      `SELECT cardinality(example_review_ids) AS count FROM clinical.image_readings
       WHERE image_id = $1`,
      [imageId]
    );
    expect(used.rows[0]!.count).toBe(1);
    expect(await learning()).toMatchObject({ examples: 1, examplesPerReading: 2 });

    await send('POST', `/v1/patients/${model}/consents`, {
      body: { purpose: 'ai_training', granted: false },
    });
    sent.length = 0;
    await drafted(patient);
    expect(sent[0]!.examples).toEqual([]);
    expect((await learning()).examples).toBe(0);
  });

  it('counts what dentists changed, for this clinic only', async () => {
    const { reviews, findings, agreement } = await learning();
    expect(reviews).toBe(5);
    expect(findings.find((each) => each.code === 'crown')).toMatchObject({
      corrected: 1,
      rejected: 1,
    });
    // Additions without a draft are not something the AI missed.
    expect(findings.find((each) => each.code === 'missing')).toMatchObject({ added: 1 });
    expect(agreement.withoutExamples).toEqual({ kept: 0, drafted: 2 });
    expect(await learning(beta)).toMatchObject({ reviews: 0, findings: [] });
  });

  it('lists X-rays that wait for a dentist on the dashboard', async () => {
    const dashboard = async (role: SystemRole) =>
      (await send('GET', '/v1/dashboard', { role })).json<DashboardResponse>();
    const mine = await dashboard('dentist');
    expect(mine.counts.waitingXrays).toBeGreaterThan(0);
    expect(mine.waitingXrays[0]).toMatchObject({ patient: { givenName: 'Ida' } });
    expect(mine.counts.models).toBe(5);
    const desk = await dashboard('receptionist');
    expect(desk.waitingXrays).toEqual([]);
    expect(desk.counts).toMatchObject({ waitingXrays: 0, models: 0 });
  });

  it('never changes a finished review', async () => {
    for (const table of ['image_reviews', 'image_review_findings', 'image_review_positions']) {
      await expect(db.owner.query(`DELETE FROM clinical.${table}`)).rejects.toThrow();
    }
  });

  it('lets a tooth be adjusted by hand later, and a newer X-ray place it again', async () => {
    const patient = await newPatient();
    const placed = async (tip: number) => {
      const { imageId } = await upload(newJpeg(), { patient });
      const position = { tooth: '26', tip, level: 'below' };
      expect((await review(imageId, { positions: [position] })).statusCode).toBe(201);
      return position;
    };
    const first = await placed(20);
    const { id } = (await send('POST', '/v1/sessions', { body: { patientId: patient } })).json<{
      id: string;
    }>();
    const adjust = (adjustment: Record<string, number> | null) =>
      send('POST', `/v1/sessions/${id}/teeth`, {
        role: 'dentist',
        body: { tooth: '26', adjustment },
      });
    const byHand = {
      ...{ tip: 5, turn: 10, along: 0, out: 0, rise: 1 },
      ...{ crownWidth: 100, crownHeight: 80, rootLength: 100 },
    };
    expect((await adjust(byHand)).statusCode).toBe(201);
    expect((await chart(patient)).positions).toMatchObject([
      { tooth: '26', tip: 5, level: 'in_line', adjusted: { turn: 10, crownHeight: 80 } },
    ]);
    expect((await adjust(null)).statusCode).toBe(201);
    expect((await chart(patient)).positions).toEqual([first]);

    // The newer X-ray decides where it stands; the shape set by hand stays.
    await adjust(byHand);
    const second = await placed(-15);
    const [now] = (await chart(patient)).positions;
    expect(now).toMatchObject({ ...second, adjusted: { crownHeight: 80 } });
    expect(now!.adjusted!.turn).toBeUndefined();
  });
});
