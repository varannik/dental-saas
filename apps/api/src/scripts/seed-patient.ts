import '../platform/env.js';
import {
  PERIO_SITES,
  type ClinicalSession,
  type CommandType,
  type Diagnosis,
  type FindingCode,
  type Patient,
  type Procedure,
  type Surface,
  type TreatmentPlan,
} from '@dental/contracts';
import { registerDiagnosisCommands } from '../modules/diagnoses/commands.js';
import { CommandBus, type Actor } from '../modules/commands/bus.js';
import { registerHistoryCommands } from '../modules/history/commands.js';
import { registerImagingCommands } from '../modules/imaging/commands.js';
import { inspectImage, sha256Of } from '../modules/imaging/image-file.js';
import { FileImageStore } from '../modules/imaging/store.js';
import { registerPatientCommands } from '../modules/patients/commands.js';
import { registerPlanCommands } from '../modules/plans/commands.js';
import { registerProcedureCommands } from '../modules/procedures/commands.js';
import { registerSessionCommands } from '../modules/sessions/commands.js';
import { createPool, type Pool } from '../platform/db.js';
import { SecretBox } from '../platform/secret-box.js';
import { drawDemoXray, type DemoTooth } from './demo-xray.js';

/**
 * Seeds one invented patient who shows every screen: pnpm --filter @dental/api db:seed-patient,
 * or `make demo-patient`. Run the demo clinic seed first.
 *
 * Everything goes through the command bus as the demo dentist and assistant, so the rules, the
 * chart and the audit chain are the real ones. Each step has a fixed idempotency key: running it
 * again adds nothing. Visits carry the moment of the seed, because the record cannot be
 * back-dated. No AI reading is made up: the X-rays are drawings, reviewed by hand or waiting.
 */

const KEY = 'demo-patient-1';

async function actorFor(pool: Pool, email: string): Promise<Actor> {
  const user = (await pool.query<{ id: string }>('SELECT id FROM core.auth_find_user($1)', [email]))
    .rows[0];
  const clinic =
    user &&
    (
      await pool.query<{ clinic_id: string }>(
        `SELECT clinic_id FROM core.auth_memberships($1) WHERE clinic_name = 'Demo Dental'`,
        [user.id]
      )
    ).rows[0];
  if (!user || !clinic) throw new Error(`${email} is missing. Run make demo first.`);
  const { rows } = await pool.query<{ key: string }>(
    'SELECT key FROM core.auth_permissions($1, $2) AS key',
    [user.id, clinic.clinic_id]
  );
  return { userId: user.id, clinicId: clinic.clinic_id, permissions: rows.map((row) => row.key) };
}

/** The same image id at every run, shaped like a UUID. */
function fixedId(text: string): string {
  const hex = sha256Of(Buffer.from(text));
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production.');
  const { DATABASE_URL, DATA_ENCRYPTION_KEY, IMAGE_DIR = './data/images' } = process.env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to the application connection.');
  const box = DATA_ENCRYPTION_KEY
    ? SecretBox.fromBase64(DATA_ENCRYPTION_KEY)
    : SecretBox.development();
  const store = new FileImageStore(IMAGE_DIR, box);
  const pool = createPool(DATABASE_URL);
  try {
    await seed(pool, box, store);
  } finally {
    await pool.end();
  }
}

async function seed(pool: Pool, box: SecretBox, store: FileImageStore) {
  const bus = new CommandBus(pool);
  registerPatientCommands(bus, box);
  registerHistoryCommands(bus);
  registerSessionCommands(bus);
  registerDiagnosisCommands(bus);
  registerPlanCommands(bus);
  registerProcedureCommands(bus);
  registerImagingCommands(bus, { reader: null, reason: 'manual' });

  const dentist = await actorFor(pool, 'dentist@demo.test');
  const assistant = await actorFor(pool, 'assistant@demo.test');

  async function run<Result>(
    step: string,
    type: CommandType,
    payload: Record<string, unknown>,
    actor = dentist
  ): Promise<Result> {
    try {
      const idempotencyKey = `${KEY}:${step}`;
      const outcome = await bus.execute({ type, payload, idempotencyKey, source: 'system' }, actor);
      return outcome.result as Result;
    } catch (error) {
      throw new Error(`Step "${step}" failed: ${JSON.stringify(error)}`, { cause: error });
    }
  }

  const patient = await run<Patient>('patient', 'patient.create', {
    givenName: 'Nora',
    familyName: 'Demo',
    birthDate: '1978-04-12',
    sex: 'female',
    phone: '+44 20 7946 0123',
    email: 'nora@demo.test',
    nationalId: 'DEMO-4821',
    force: true,
  });
  const patientId = patient.id;

  // --- History and consent ---
  const history: Record<string, unknown>[] = [
    { kind: 'allergy', label: 'Penicillin', severity: 'severe', detail: 'Swelling of the face' },
    { kind: 'allergy', label: 'Latex', severity: 'mild', detail: 'Skin rash' },
    { kind: 'condition', label: 'Type 2 diabetes', onsetDate: '2016-05-01' },
    { kind: 'condition', label: 'High blood pressure', onsetDate: '2019-09-01' },
    { kind: 'medication', label: 'Metformin', detail: '500 mg twice a day' },
    { kind: 'medication', label: 'Amlodipine', detail: '5 mg once a day' },
    { kind: 'risk_factor', label: 'Smoking', detail: '5 cigarettes a day' },
  ];
  for (const [index, entry] of history.entries()) {
    await run(`history-${index}`, 'history.add', { patientId, ...entry });
  }
  const ibuprofen = await run<{ id: string }>('history-ibuprofen', 'history.add', {
    patientId,
    kind: 'medication',
    label: 'Ibuprofen',
    detail: '400 mg when in pain',
  });
  await run('history-ibuprofen-end', 'history.end', {
    patientId,
    entryId: ibuprofen.id,
    reason: 'stopped',
    note: 'No longer needed',
  });
  for (const purpose of ['ai_image_analysis', 'ai_training']) {
    await run(`consent-${purpose}`, 'consent.record', { patientId, purpose, granted: true });
  }

  const startVisit = (step: string, chiefComplaint: string) =>
    run<ClinicalSession>(step, 'session.start', { patientId, chiefComplaint });
  const note = (step: string, sessionId: string, body: string, type = 'clinical') =>
    run(step, 'note.add', { sessionId, body, type });
  type Seen = [tooth: string, code: FindingCode, surfaces?: Surface[], note?: string];
  const record = async (step: string, sessionId: string, seen: Seen[]) => {
    for (const [tooth, code, surfaces, words] of seen) {
      await run(`${step}-${tooth}-${code}`, 'finding.add', {
        sessionId,
        tooth,
        code,
        ...(surfaces ? { surfaces } : {}),
        ...(words ? { note: words } : {}),
      });
    }
  };
  const upload = async (step: string, teeth: Record<string, DemoTooth>) => {
    const bytes = drawDemoXray(teeth);
    const { contentType, width, height } = inspectImage(bytes)!;
    const imageId = fixedId(`${dentist.clinicId}:${KEY}:${step}`);
    const sha256 = sha256Of(bytes);
    // The file first, as the upload route does, so the record never points to nothing.
    await store.put({ clinicId: dentist.clinicId, imageId, sha256 }, bytes);
    await run(step, 'image.add', {
      ...{ patientId, imageId, kind: 'opg', contentType, width, height, sha256 },
      byteSize: bytes.length,
    });
    return imageId;
  };

  // --- Visit 1: examination, signed and later corrected ---
  const first = await startVisit('visit-1', 'Pain in the lower right when chewing');
  await record('finding', first.id, [
    ['36', 'missing'],
    ['16', 'caries', ['M', 'O']],
    ['46', 'caries', ['O', 'D']],
    ['46', 'percussion_pain'],
    ['26', 'restoration', ['O']],
    ['14', 'defective_restoration', ['D', 'O'], 'Open edge'],
    ['11', 'fracture', ['I'], 'Small chip'],
    ['13', 'abfraction', ['B']],
    ['31', 'calculus', ['L']],
    ['41', 'calculus', ['L']],
    ['33', 'recession', ['B']],
    ['47', 'mobility'],
    ['22', 'rotated'],
  ]);
  const probed = [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27]
    .concat([47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 37])
    .map(String);
  await run('perio', 'perio.record', {
    sessionId: first.id,
    measurements: probed.flatMap((tooth, index) =>
      PERIO_SITES.map((site, place) => {
        const molar = Number(tooth[1]) >= 6;
        const pocketDepth = (molar ? 3 : 2) + ((index + place) % 3 === 0 ? 1 : 0);
        const deep = tooth === '47' && site.startsWith('D');
        return {
          tooth,
          site,
          pocketDepth: deep ? 6 : pocketDepth,
          bleeding: deep || pocketDepth >= 4,
          ...(tooth === '33' && site === 'B' ? { recession: 2 } : {}),
        };
      })
    ),
  });

  const before: Record<string, DemoTooth> = {
    '36': { gap: true },
    '16': { decay: true },
    '46': { decay: true, lesion: true },
    '26': { filling: true },
    '14': { filling: true },
    '48': { buried: true },
  };
  const reviewed = await upload('xray-1', before);
  await run('xray-1-review', 'image.review', {
    imageId: reviewed,
    findings: [
      { tooth: '48', code: 'impacted', note: 'Leans against tooth 47' },
      { tooth: '46', code: 'periapical_lesion' },
      { tooth: '36', code: 'missing' },
    ],
    positions: [
      { tooth: '48', tip: 60, level: 'buried' },
      { tooth: '37', tip: 15, level: 'in_line' },
    ],
    wholeMouthChecked: true,
  });

  const diagnose = (step: string, sessionId: string, fields: Record<string, unknown>) =>
    run<Diagnosis>(step, 'diagnosis.record', { sessionId, ...fields });
  await diagnose('diagnosis-46', first.id, {
    ...{ tooth: '46', code: 'irreversible_pulpitis', certainty: 'definite' },
  });
  await diagnose('diagnosis-16', first.id, {
    ...{ tooth: '16', code: 'caries_dentine', certainty: 'definite' },
  });
  await diagnose('diagnosis-gums', first.id, { code: 'periodontitis', certainty: 'probable' });
  const refused = await run<Diagnosis>(
    'diagnosis-14',
    'diagnosis.suggest',
    { sessionId: first.id, tooth: '14', code: 'cracked_tooth', certainty: 'possible' },
    assistant
  );
  await run('diagnosis-14-reject', 'diagnosis.reject', {
    diagnosisId: refused.id,
    reason: 'The filling is open; the tooth has no crack',
  });

  // --- Treatment plan ---
  const created = await run<TreatmentPlan>('plan', 'plan.create', {
    patientId,
    title: 'Pain relief and restoration',
  });
  const planId = created.id;
  const addItem = async (step: string, fields: Record<string, unknown>) => {
    const plan = await run<TreatmentPlan>(`item-${step}`, 'plan_item.add', { planId, ...fields });
    return plan.items.at(-1)!.id;
  };
  const clean = await addItem('clean', { procedureCode: 'scale_polish' });
  const rootCanal = await addItem('root-canal', { procedureCode: 'root_canal_molar', tooth: '46' });
  const filling = await addItem('filling', {
    ...{ procedureCode: 'composite_filling', tooth: '16', surfaces: ['M', 'O'] },
  });
  const crown = await addItem('crown', { procedureCode: 'crown', tooth: '46' });
  await addItem('implant', { procedureCode: 'implant_placement', tooth: '36' });
  await addItem('implant-crown', { procedureCode: 'implant_crown', tooth: '36' });
  await addItem('wisdom', { procedureCode: 'extraction_surgical', tooth: '48' });
  const whitening = await addItem('whitening', { procedureCode: 'whitening' });
  await run('item-whitening-cancel', 'plan_item.cancel', {
    itemId: whitening,
    reason: 'The patient decided against it',
  });
  await run('plan-accept', 'plan.accept', { planId });

  const treat = async (step: string, sessionId: string, fields: Record<string, unknown>) =>
    run<Procedure>(step, 'procedure.start', { sessionId, ...fields });
  const finish = (step: string, procedure: Procedure) =>
    run(`${step}-done`, 'procedure.complete', { procedureId: procedure.id });
  const close = async (step: string, sessionId: string, sign: boolean) => {
    await run(`${step}-complete`, 'session.complete', { sessionId });
    if (sign) await run(`${step}-sign`, 'session.sign', { sessionId });
  };

  await finish('clean', await treat('clean', first.id, { planItemId: clean }));
  await note('note-1', first.id, 'Tooth 46 hurts when tapped. Deep decay close to the nerve.');
  await note('note-1-plan', first.id, 'Root canal first, then the filling on 16.', 'plan');
  await close('visit-1', first.id, true);
  await run('visit-1-amend', 'session.amend', {
    sessionId: first.id,
    reason: 'The cold test was left out',
    actions: [
      { type: 'note.add', payload: { body: 'Cold test on 46: long pain after the stimulus.' } },
    ],
  });

  // --- Visit 2: finished and signed ---
  const second = await startVisit('visit-2', 'Filling on the upper right');
  await finish('filling', await treat('filling', second.id, { planItemId: filling }));
  const stopped = await treat('sealant', second.id, {
    ...{ procedureCode: 'fissure_sealant', tooth: '17' },
  });
  await run('sealant-cancel', 'procedure.cancel', {
    procedureId: stopped.id,
    reason: 'The tooth could not be kept dry',
  });
  await note('note-2', second.id, 'Composite, shade A2. Bite checked.');
  await close('visit-2', second.id, true);

  // --- Visit 3: finished, waiting for a signature ---
  const third = await startVisit('visit-3', 'Root canal on the lower right');
  await finish('root-canal', await treat('root-canal', third.id, { planItemId: rootCanal }));
  await note('note-3', third.id, 'Three canals cleaned and filled. Crown at the next visit.');
  await close('visit-3', third.id, false);
  await upload('xray-2', {
    ...before,
    '16': { filling: true },
    '46': { filling: true, rootFilling: true, lesion: true },
  });

  // --- Visit 4: open, with work in progress and a decision to make ---
  const fourth = await startVisit('visit-4', 'Crown on the lower right');
  await record('finding-4', fourth.id, [
    ['26', 'sensitivity'],
    ['45', 'watch', undefined, 'Check again in six months'],
  ]);
  await run(
    'diagnosis-26',
    'diagnosis.suggest',
    { sessionId: fourth.id, tooth: '26', code: 'dentine_hypersensitivity', certainty: 'probable' },
    assistant
  );
  await treat('crown', fourth.id, { planItemId: crown });
  await note('note-4', fourth.id, 'Tooth 46 has no pain since the root canal.');

  console.log(`Demo patient "Nora Demo", file ${patient.fileNumber}: /patients/${patientId}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
