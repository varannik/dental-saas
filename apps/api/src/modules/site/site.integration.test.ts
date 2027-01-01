import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpgRequestList, PatientImages, SiteStatus, SystemRole } from '@dental/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withClinic } from '../../platform/db.js';
import { SecretBox } from '../../platform/secret-box.js';
import { buildServer } from '../../server.js';
import {
  accessToken,
  createClinic,
  createMember,
  startTestDatabase,
  type TestDatabase,
} from '../../testing/database.js';
import { fakeJpeg } from '../../testing/images.js';
import { verifyChain } from '../audit/chain.js';
import { createDummyHash } from '../identity/passwords.js';
import { IdentityService } from '../identity/service.js';
import { ChallengeTokens, loadSigningKeys, TokenService } from '../identity/tokens.js';
import { FileImageStore } from '../imaging/store.js';
import type { SiteOptions } from './routes.js';

/** ADR 0016: visitors can only send, staff decide, and what was sent is deleted in time. */

let db: TestDatabase;
let app: FastifyInstance;
let closedSite: FastifyInstance;
let tokens: TokenService;
let root = '';
const alpha: Record<string, string> = {};
const beta: Record<string, string> = {};

async function server(site?: SiteOptions) {
  const keys = loadSigningKeys();
  const box = SecretBox.development();
  const own = new TokenService(keys, 600);
  const built = await buildServer({
    identity: {
      pool: db.pool,
      tokens: own,
      service: new IdentityService({
        pool: db.pool,
        tokens: own,
        challenges: new ChallengeTokens(keys),
        secrets: box,
        dummyHash: await createDummyHash(),
      }),
      cookie: { secure: false, sameSite: 'lax' },
      dataBox: box,
    },
    imaging: {
      examplesPerReading: 0,
      store: new FileImageStore(root, box),
      choice: { reader: null, reason: 'manual' },
    },
    site,
  });
  await built.ready();
  return { built, own };
}

let visitor = 0;
/** Sends the public form, from a new address each time unless one is given. */
async function submit(
  fields: Record<string, string>,
  options: { image?: Buffer; address?: string; to?: FastifyInstance } = {}
) {
  const form = new FormData();
  const all = { id: randomUUID(), locale: 'fa', consent: 'assessment-v1', ...fields };
  for (const [name, value] of Object.entries(all)) form.append(name, value);
  if (options.image) form.append('image', new Blob([new Uint8Array(options.image)]), 'opg.jpg');
  const encoded = new Response(form);
  return (options.to ?? app).inject({
    method: 'POST',
    url: '/v1/site/opg-requests',
    headers: { 'content-type': encoded.headers.get('content-type')! },
    payload: Buffer.from(await encoded.arrayBuffer()),
    remoteAddress: options.address ?? `10.0.0.${++visitor}`,
  });
}
let serial = 0;
const jpeg = () => Buffer.concat([fakeJpeg(1600, 800), Buffer.from(String(serial++))]);

async function staff(
  method: 'GET' | 'POST',
  url: string,
  role: SystemRole,
  options: { clinic?: Record<string, string>; body?: Record<string, unknown> } = {}
) {
  const clinic = options.clinic ?? alpha;
  const token = await accessToken(tokens, {
    userId: clinic[role]!,
    clinicId: clinic.clinic!,
    role,
  });
  return app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
    ...(options.body ? { payload: options.body } : {}),
  });
}
const inbox = async (role: SystemRole = 'dentist', clinic = alpha) =>
  (await staff('GET', '/v1/opg-requests', role, { clinic })).json<OpgRequestList>().requests;
const files = async () =>
  (await readdir(root, { recursive: true, withFileTypes: true })).filter((each) => each.isFile())
    .length;

beforeAll(async () => {
  db = await startTestDatabase();
  root = await mkdtemp(join(tmpdir(), 'site-'));
  alpha.clinic = await createClinic(db.owner, 'Alpha Dental');
  beta.clinic = await createClinic(db.owner, 'Beta Dental');
  for (const role of ['dentist', 'assistant', 'receptionist', 'manager'] as const) {
    alpha[role] = await createMember(db.owner, alpha.clinic, role);
  }
  beta.dentist = await createMember(db.owner, beta.clinic, 'dentist');
  const open = await server({ clinicId: alpha.clinic, retentionDays: 30 });
  app = open.built;
  tokens = open.own;
  closedSite = (await server()).built;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await closedSite?.close();
  await db?.close();
  await rm(root, { recursive: true, force: true });
});

describe('website OPG requests', () => {
  it('is closed until the site has a clinic', async () => {
    const status = async (from: FastifyInstance) =>
      (await from.inject({ method: 'GET', url: '/v1/site' })).json<SiteStatus>();
    expect(await status(closedSite)).toEqual({ open: false });
    expect(await status(app)).toEqual({ open: true, retentionDays: 30 });
    const refused = await submit({ kind: 'upload', phone: '09100000001' }, { to: closedSite });
    expect(refused.statusCode).toBe(404);
  });

  it('takes an upload, and a request with a national ID, into the inbox of its clinic', async () => {
    const image = jpeg();
    const sent = await submit({ kind: 'upload', phone: '۰۹۱۰ ۰۰۰ ۰۰۰۲' }, { image });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json()).toEqual({ received: true });
    expect(
      (await submit({ kind: 'request', phone: '09100000003', nationalId: '۰۰۱۲۳۴۵۶۷۸' })).statusCode
    ).toBe(201);

    const [upload, request] = await inbox('receptionist');
    expect(upload).toMatchObject({
      kind: 'upload',
      phone: '09100000002',
      nationalId: null,
      locale: 'fa',
      image: { contentType: 'image/jpeg', width: 1600, height: 800 },
    });
    expect(request).toMatchObject({ kind: 'request', nationalId: '0012345678', image: null });
    expect(await inbox('dentist', beta)).toEqual([]);

    const file = `/v1/opg-requests/${upload!.id}/file`;
    const shown = await staff('GET', file, 'dentist');
    expect(shown.rawPayload.equals(image)).toBe(true);
    expect((await staff('GET', file, 'receptionist')).statusCode).toBe(403);
    expect((await staff('GET', file, 'dentist', { clinic: beta })).statusCode).toBe(404);
    expect((await staff('GET', '/v1/opg-requests', 'manager')).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: file })).statusCode).toBe(401);
  });

  it('never stores contact details in the clear', async () => {
    const { rows } = await db.owner.query<{ all: string }>(
      `SELECT concat(
         (SELECT string_agg(r::text, ' ') FROM clinical.opg_requests r),
         (SELECT string_agg(c::text, ' ') FROM voice.commands c),
         (SELECT string_agg(a::text, ' ') FROM audit.audit_log a)) AS all`
    );
    expect(rows[0]!.all).toContain('opg_request.submit');
    expect(rows[0]!.all).not.toContain('0910000000');
    expect(rows[0]!.all).not.toContain('0012345678');
  });

  it('refuses forms that are incomplete or not an image, and keeps no file', async () => {
    const before = await files();
    const phone = '09100000004';
    for (const [fields, image] of [
      [{ kind: 'upload', phone }, undefined],
      [{ kind: 'upload', phone }, Buffer.from('<script>alert(1)</script>')],
      [{ kind: 'upload', phone }, fakeJpeg(100, 50)],
      [{ kind: 'upload', phone: '12' }, jpeg()],
      [{ kind: 'upload', phone, consent: 'on' }, jpeg()],
      [{ kind: 'request', phone }, undefined],
      [{ kind: 'request', phone, nationalId: '0012345678' }, jpeg()],
    ] as [Record<string, string>, Buffer | undefined][]) {
      const response = await submit(fields, { image });
      expect(response.statusCode, JSON.stringify(fields)).toBe(400);
    }
    const garbage = await app.inject({
      method: 'POST',
      url: '/v1/site/opg-requests',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      payload: 'not a form',
      remoteAddress: '10.0.9.9',
    });
    expect(garbage.statusCode).toBe(400);
    expect(await files()).toBe(before);
  });

  it('counts a form that is sent again once', async () => {
    const before = (await inbox()).length;
    const again = { id: randomUUID(), kind: 'upload', phone: '09100000005' };
    const image = jpeg();
    const together = await Promise.all([submit(again, { image }), submit(again, { image })]);
    expect(together.map((each) => each.statusCode)).toEqual([201, 201]);
    expect((await submit(again, { image })).statusCode).toBe(201);
    expect(await inbox()).toHaveLength(before + 1);
    const stored = await staff('GET', `/v1/opg-requests/${again.id}/file`, 'dentist');
    expect(stored.rawPayload.equals(image)).toBe(true);
  });

  it('limits requests per phone number, also from many addresses at once', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        submit({ kind: 'request', phone: '09100000006', nationalId: '0000000001' })
      )
    );
    expect(results.filter((each) => each.statusCode === 201)).toHaveLength(5);
    expect(results.filter((each) => each.statusCode === 429)).toHaveLength(3);
  });

  it('limits requests per address', async () => {
    const codes: number[] = [];
    for (let n = 0; n < 21; n += 1) {
      const sent = await submit({ kind: 'upload', phone: '1' }, { address: '10.0.8.8' });
      codes.push(sent.statusCode);
    }
    expect(codes.slice(0, 20).every((code) => code === 400)).toBe(true);
    expect(codes[20]).toBe(429);
  });

  it("adds an OPG to a patient's record, for those who may add images", async () => {
    const image = jpeg();
    const id = randomUUID();
    await submit({ id, kind: 'upload', phone: '09100000007' }, { image });
    const patientId = (
      await app.inject({
        method: 'POST',
        url: '/v1/patients',
        headers: {
          authorization: `Bearer ${await accessToken(tokens, {
            userId: alpha.receptionist!,
            clinicId: alpha.clinic!,
            role: 'receptionist',
          })}`,
          'idempotency-key': randomUUID(),
        },
        payload: { givenName: 'Sara', familyName: 'Site', birthDate: '1980-01-01', sex: 'female' },
      })
    ).json<{ id: string }>().id;
    const url = `/v1/opg-requests/${id}/attach`;
    expect((await staff('POST', url, 'receptionist', { body: { patientId } })).statusCode).toBe(
      403
    );
    const attached = await staff('POST', url, 'dentist', { body: { patientId } });
    expect(attached.statusCode, attached.body).toBe(200);
    expect((await inbox()).some((each) => each.id === id)).toBe(false);
    expect((await staff('POST', url, 'dentist', { body: { patientId } })).statusCode).toBe(404);

    const images = (
      await staff('GET', `/v1/patients/${patientId}/images`, 'dentist')
    ).json<PatientImages>().images;
    expect(images.map((each) => each.id)).toEqual([id]);
    const file = await staff('GET', `/v1/images/${id}/file`, 'dentist');
    expect(file.rawPayload.equals(image)).toBe(true);
  });

  it('deletes only what has expired, and never an image that a patient record took over', async () => {
    const open = await inbox('receptionist');
    const closing = open.find((each) => each.kind === 'request')!;
    const closed = await staff('POST', `/v1/opg-requests/${closing.id}/close`, 'receptionist');
    expect(closed.statusCode).toBe(200);
    await expect(
      withClinic(db.pool, alpha.clinic!, (client) =>
        client.query('DELETE FROM clinical.opg_requests')
      )
    ).rejects.toThrow(/only after it expires/);

    await app.purgeOpgRequests!();
    expect(await inbox()).toHaveLength(open.length - 1);

    await db.owner.query('ALTER TABLE clinical.opg_requests DISABLE TRIGGER opg_requests_guard');
    await db.owner.query(
      `UPDATE clinical.opg_requests
       SET received_at = received_at - interval '31 days', expires_at = expires_at - interval '31 days'`
    );
    await db.owner.query('ALTER TABLE clinical.opg_requests ENABLE TRIGGER opg_requests_guard');
    expect(await inbox()).toEqual([]);
    await app.purgeOpgRequests!();
    const left = await db.owner.query('SELECT 1 FROM clinical.opg_requests');
    expect(left.rowCount).toBe(0);
    // Only the attached one.
    expect(await files()).toBe(1);
    const chain = await withClinic(db.pool, alpha.clinic!, (client) =>
      verifyChain(client, alpha.clinic!)
    );
    expect(chain).toMatchObject({ ok: true });
  });
});
