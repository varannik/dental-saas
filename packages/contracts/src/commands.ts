import { z } from 'zod';
import {
  AMENDMENT_ACTIONS,
  DIAGNOSIS_CERTAINTY,
  DIAGNOSIS_CODES,
  isValidFdi,
  NOTE_TYPES,
  PERIO_SITES,
  SURFACES,
  surfacesOf,
  type Surface,
} from './chart.js';
import { FINDING_CODES, FINDINGS, findingsConflict, isGap, type FindingCode } from './findings.js';
import { ALLERGY_SEVERITIES, HISTORY_END_REASONS, HISTORY_KINDS } from './history.js';
import {
  ADJUSTMENT_LIMITS,
  CONSENT_PURPOSES,
  IMAGE_KINDS,
  IMAGE_LIMITS,
  IMAGE_TYPES,
  MAX_TIP,
  TOOTH_LEVELS,
} from './imaging.js';
import { PATIENT_SEX } from './patients.js';
import type { PermissionKey } from './permissions.js';
import { OPG_REQUEST_KINDS, SITE_CONSENT_VERSION, SITE_IMAGE_BYTES, SITE_LOCALES } from './site.js';

/**
 * The command registry: the single definition of every state change (spec sections E and O).
 * REST routes, the voice interpreter's tool list and the tests all build on these
 * definitions, which keeps voice and GUI on the same logic. Handlers live in the API.
 */

/**
 * How much confirmation a command needs (spec section H). R0 reads and navigates; R1 selects
 * a patient; R2 is a clinical or cost write; R3 is irreversible or administrative and always
 * needs a click on screen.
 */
export const RISK_TIERS = ['R0', 'R1', 'R2', 'R3'] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export const COMMAND_SOURCES = ['gui', 'voice', 'system'] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

export interface CommandDefinition<Payload extends z.ZodType = z.ZodType> {
  type: string;
  description: string;
  permission: PermissionKey;
  risk: RiskTier;
  payload: Payload;
  /**
   * What the command log stores instead of the payload, for commands that carry an
   * identifier that is encrypted at rest, such as a national ID.
   */
  redact?: (payload: z.infer<Payload>) => unknown;
}

function defineCommand<Payload extends z.ZodType>(
  definition: CommandDefinition<Payload>
): CommandDefinition<Payload> {
  return definition;
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isCurrency(value: string): boolean {
  return Intl.supportedValuesOf('currency').includes(value);
}

/** Supported tooth notations. Only FDI has a parser and chart so far (spec section Q, 10). */
export const TOOTH_NOTATIONS = ['FDI'] as const;

export const clinicOnboard = defineCommand({
  type: 'clinic.onboard',
  description: 'Create a clinic with its settings and its first administrator.',
  permission: 'platform.manage',
  risk: 'R3',
  payload: z
    .object({
      name: z.string().trim().min(1).max(200),
      country: z.string().regex(/^[A-Z]{2}$/, 'Use an ISO 3166 country code such as GB.'),
      currency: z.string().refine(isCurrency, 'Use an ISO 4217 currency code such as GBP.'),
      timezone: z.string().refine(isTimeZone, 'Unknown time zone.'),
      defaultLocale: z
        .string()
        .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Use a language tag such as en or fa-IR.'),
      toothNotation: z.enum(TOOTH_NOTATIONS).default('FDI'),
      /** Key of a regulatory profile; the profile turns the clinic's rules into settings. */
      regulatoryProfile: z.string().min(1).max(100),
      admin: z
        .object({
          email: z.string().trim().toLowerCase().email().max(320),
          /** argon2id hash of a one-time password; the operator CLI prints the password once. */
          passwordHash: z.string().startsWith('$argon2id$'),
        })
        .strict(),
    })
    .strict(),
});

export type ClinicOnboard = z.infer<typeof clinicOnboard.payload>;

export const clinicUpdateSettings = defineCommand({
  type: 'clinic.update_settings',
  description: "Change the clinic's name, default language or time zone.",
  permission: 'admin.manage',
  risk: 'R3',
  payload: z
    .object({
      /** The version the change was made against; a stale version is a conflict. */
      version: z.number().int().positive(),
      name: z.string().trim().min(1).max(200).optional(),
      defaultLocale: z
        .string()
        .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Use a language tag such as en or fa-IR.')
        .optional(),
      timezone: z.string().refine(isTimeZone, 'Unknown time zone.').optional(),
    })
    .strict()
    .refine(
      (payload) => payload.name ?? payload.defaultLocale ?? payload.timezone,
      'Change at least one setting.'
    ),
});

export type ClinicUpdateSettings = z.infer<typeof clinicUpdateSettings.payload>;

function isPastDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(value) &&
    value >= '1900-01-01' &&
    date.getTime() <= Date.now()
  );
}

const personName = z.string().trim().min(1).max(100);
const birthDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .refine(isPastDate, 'Enter a real date of birth, not in the future.');
const phone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s().-]{6,24}$/, 'Enter a phone number.')
  .refine((value) => value.replace(/\D/g, '').length >= 6, 'Enter a phone number.');
const email = z.string().trim().toLowerCase().email().max(320);
const nationalId = z
  .string()
  .trim()
  .min(4)
  .max(32)
  .regex(/^[A-Za-z0-9\s-]+$/, 'Use letters, digits, spaces or hyphens.');

/** The national ID is encrypted at rest, so the command log keeps only whether one was sent. */
function redactNationalId<T extends { nationalId?: string | null }>(payload: T) {
  return payload.nationalId ? { ...payload, nationalId: '[redacted]' } : payload;
}

export const patientCreate = defineCommand({
  type: 'patient.create',
  description: 'Register a new patient.',
  permission: 'patient.write',
  risk: 'R2',
  payload: z
    .object({
      givenName: personName,
      familyName: personName,
      birthDate,
      sex: z.enum(PATIENT_SEX),
      phone: phone.optional(),
      email: email.optional(),
      nationalId: nationalId.optional(),
      /** Create even though possible duplicates were found and reviewed. */
      force: z.boolean().default(false),
    })
    .strict(),
  redact: redactNationalId,
});

export type PatientCreate = z.infer<typeof patientCreate.payload>;

export const patientUpdate = defineCommand({
  type: 'patient.update',
  description: "Change a patient's details, or archive or restore the patient.",
  permission: 'patient.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      version: z.number().int().positive(),
      givenName: personName.optional(),
      familyName: personName.optional(),
      birthDate: birthDate.optional(),
      sex: z.enum(PATIENT_SEX).optional(),
      /** null removes the value. */
      phone: phone.nullable().optional(),
      email: email.nullable().optional(),
      nationalId: nationalId.nullable().optional(),
      /** Patients are archived, never deleted. */
      status: z.enum(['active', 'archived']).optional(),
    })
    .strict()
    .refine(
      ({ patientId: _id, version: _version, ...changes }) =>
        Object.values(changes).some((value) => value !== undefined),
      'Change at least one detail.'
    ),
  redact: redactNationalId,
});

export type PatientUpdate = z.infer<typeof patientUpdate.payload>;

export const historyAdd = defineCommand({
  type: 'history.add',
  description: 'Record a condition, medication, allergy or risk factor for a patient.',
  permission: 'history.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      kind: z.enum(HISTORY_KINDS),
      label: z.string().trim().min(1).max(200),
      code: z.string().trim().min(1).max(50).optional(),
      detail: z.string().trim().min(1).max(500).optional(),
      severity: z.enum(ALLERGY_SEVERITIES).optional(),
      onsetDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
        .refine(isPastDate, 'Enter a real date, not in the future.')
        .optional(),
    })
    .strict()
    .refine((payload) => payload.kind === 'allergy' || payload.severity === undefined, {
      message: 'Only allergies have a severity.',
      path: ['severity'],
    }),
});

export type HistoryAdd = z.infer<typeof historyAdd.payload>;

export const historyEnd = defineCommand({
  type: 'history.end',
  description: 'End a history entry as resolved, stopped or entered in error. Nothing is deleted.',
  permission: 'history.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      entryId: z.string().uuid(),
      reason: z.enum(HISTORY_END_REASONS),
      note: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
});

export type HistoryEnd = z.infer<typeof historyEnd.payload>;

const tooth = z.string().refine(isValidFdi, 'Use an FDI tooth number such as 16.');

export const sessionStart = defineCommand({
  type: 'session.start',
  description: "Open today's clinical session for a patient.",
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      chiefComplaint: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
});

export type SessionStart = z.infer<typeof sessionStart.payload>;

export const sessionComplete = defineCommand({
  type: 'session.complete',
  description: 'Mark a session as completed. Signing follows in C6.',
  permission: 'session.write',
  risk: 'R2',
  payload: z.object({ sessionId: z.string().uuid() }).strict(),
});

export type SessionComplete = z.infer<typeof sessionComplete.payload>;

/** Why a finding does not fit its tooth or surfaces, or null. The screens use it too. */
export function findingProblem(finding: {
  tooth: string;
  code: FindingCode;
  surfaces?: readonly Surface[];
  note?: string;
  /** It says that something is no longer there. */
  ended?: true;
}): string | null {
  const { scope } = FINDINGS[finding.code];
  const { surfaces } = finding;
  if (finding.ended && finding.code === 'sound') return 'Say what is no longer there.';
  if (finding.code === 'other' && !finding.ended && !finding.note?.trim()) {
    return 'Say what it is in the note.';
  }
  if (scope === 'surface' && !surfaces?.length) return 'Choose the surfaces.';
  if (scope === 'tooth' && surfaces) return 'This finding applies to the whole tooth.';
  if (surfaces && isValidFdi(finding.tooth)) {
    const allowed = surfacesOf(finding.tooth);
    const wrong = surfaces.filter((surface) => !allowed.includes(surface));
    if (wrong.length > 0) return `Tooth ${finding.tooth} has no ${wrong.join(', ')} surface.`;
    if (new Set(surfaces).size !== surfaces.length) return 'Repeated surface.';
  }
  return null;
}

export const findingAdd = defineCommand({
  type: 'finding.add',
  description: 'Record an examination finding on a tooth or some of its surfaces.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      tooth,
      /** Leave out for a whole-tooth finding. */
      surfaces: z.array(z.enum(SURFACES)).min(1).max(5).optional(),
      code: z.enum(FINDING_CODES as [FindingCode, ...FindingCode[]]),
      /** For example a mobility grade or a restoration material. */
      value: z.string().trim().min(1).max(50).optional(),
      note: z.string().trim().min(1).max(500).optional(),
      /** The finding is no longer there: it leaves the chart and stays in the history. */
      ended: z.literal(true).optional(),
      /**
       * An earlier finding on the same tooth that this one corrects. The earlier one leaves the
       * chart in the same step and stays in the history.
       */
      supersedesId: z.string().uuid().optional(),
    })
    .strict()
    .superRefine((payload, context) => {
      const message = findingProblem(payload);
      if (message) context.addIssue({ code: 'custom', path: ['surfaces'], message });
    }),
});

export type FindingAdd = z.infer<typeof findingAdd.payload>;

const within = (key: keyof typeof ADJUSTMENT_LIMITS) =>
  z.number().min(ADJUSTMENT_LIMITS[key][0]).max(ADJUSTMENT_LIMITS[key][1]);

export const toothAdjust = defineCommand({
  type: 'tooth.adjust',
  description: 'Move or shape a tooth of the 3D model by hand, or take the change back.',
  // Dentists only, like the positions of an X-ray review.
  permission: 'diagnosis.write',
  risk: 'R2',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      tooth: tooth.refine((code) => Number(code[0]) <= 4, 'The model has only permanent teeth.'),
      /** Null takes back what was changed by hand. */
      adjustment: z
        .object({
          tip: within('tip').int(),
          turn: within('turn').int(),
          along: within('along'),
          out: within('out'),
          rise: within('rise'),
          crownWidth: within('crownWidth').int(),
          crownHeight: within('crownHeight').int(),
          rootLength: within('rootLength').int(),
        })
        .strict()
        .nullable(),
    })
    .strict(),
});

export type ToothAdjust = z.infer<typeof toothAdjust.payload>;

export const perioRecord = defineCommand({
  type: 'perio.record',
  description: 'Record periodontal probing for some or all sites.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      measurements: z
        .array(
          z
            .object({
              tooth,
              site: z.enum(PERIO_SITES),
              pocketDepth: z.number().int().min(0).max(20),
              bleeding: z.boolean().default(false),
              recession: z.number().int().min(-5).max(15).optional(),
            })
            .strict()
        )
        .min(1)
        .max(32 * 6),
    })
    .strict(),
});

export type PerioRecord = z.infer<typeof perioRecord.payload>;

export const noteAdd = defineCommand({
  type: 'note.add',
  description: 'Add a note to a session.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      type: z.enum(NOTE_TYPES).default('clinical'),
      body: z.string().trim().min(1).max(10_000),
    })
    .strict(),
});

export type NoteAdd = z.infer<typeof noteAdd.payload>;

const diagnosisFields = z
  .object({
    sessionId: z.string().uuid(),
    /** Leave out for a diagnosis of the whole mouth. */
    tooth: tooth.optional(),
    code: z.enum(DIAGNOSIS_CODES),
    /** A description; required for "other". */
    label: z.string().trim().min(1).max(200).optional(),
    certainty: z.enum(DIAGNOSIS_CERTAINTY).optional(),
  })
  .strict()
  .refine((payload) => payload.code !== 'other' || payload.label, {
    message: 'Describe the diagnosis.',
    path: ['label'],
  });

export const diagnosisSuggest = defineCommand({
  type: 'diagnosis.suggest',
  description: 'Suggest a diagnosis for a dentist to confirm.',
  permission: 'diagnosis.suggest',
  risk: 'R2',
  payload: diagnosisFields,
});

export const diagnosisRecord = defineCommand({
  type: 'diagnosis.record',
  description: 'Record a confirmed diagnosis.',
  permission: 'diagnosis.write',
  risk: 'R2',
  payload: diagnosisFields,
});

export type DiagnosisAdd = z.infer<typeof diagnosisFields>;

const decision = z
  .object({
    diagnosisId: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const diagnosisConfirm = defineCommand({
  type: 'diagnosis.confirm',
  description: 'Confirm a suggested diagnosis.',
  permission: 'diagnosis.write',
  risk: 'R2',
  payload: decision,
});

export const diagnosisReject = defineCommand({
  type: 'diagnosis.reject',
  description: 'Reject a suggested diagnosis.',
  permission: 'diagnosis.write',
  risk: 'R2',
  payload: decision,
});

export const diagnosisRetract = defineCommand({
  type: 'diagnosis.retract',
  description: 'Retract a confirmed diagnosis entered in error. A reason is required.',
  permission: 'diagnosis.write',
  risk: 'R2',
  payload: decision.required({ reason: true }),
});

export type DiagnosisDecision = z.infer<typeof decision>;

const procedureCode = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Use a procedure code from the catalog.');

export const planCreate = defineCommand({
  type: 'plan.create',
  description: 'Open a treatment plan for a patient.',
  permission: 'plan.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      title: z.string().trim().min(1).max(200).optional(),
    })
    .strict(),
});

export type PlanCreate = z.infer<typeof planCreate.payload>;

export const planItemAdd = defineCommand({
  type: 'plan_item.add',
  description: 'Add a procedure to a treatment plan, at the end or after another item.',
  permission: 'plan.write',
  risk: 'R2',
  payload: z
    .object({
      planId: z.string().uuid(),
      procedureCode,
      tooth: tooth.optional(),
      surfaces: z.array(z.enum(SURFACES)).min(1).max(5).optional(),
      note: z.string().trim().min(1).max(500).optional(),
      /** Place the item right after this one; otherwise it goes last. */
      afterItemId: z.string().uuid().optional(),
    })
    .strict()
    .superRefine((payload, context) => {
      if (payload.surfaces && payload.tooth && isValidFdi(payload.tooth)) {
        const allowed = surfacesOf(payload.tooth);
        const wrong = payload.surfaces.filter((surface) => !allowed.includes(surface));
        if (wrong.length > 0) {
          context.addIssue({
            code: 'custom',
            path: ['surfaces'],
            message: `Tooth ${payload.tooth} has no ${wrong.join(', ')} surface.`,
          });
        }
      }
      if (payload.surfaces && !payload.tooth) {
        context.addIssue({ code: 'custom', path: ['tooth'], message: 'Surfaces need a tooth.' });
      }
    }),
});

export type PlanItemAdd = z.infer<typeof planItemAdd.payload>;

export const planItemCancel = defineCommand({
  type: 'plan_item.cancel',
  description: 'Cancel a planned item. It stays in the plan, struck through.',
  permission: 'plan.write',
  risk: 'R2',
  payload: z
    .object({
      itemId: z.string().uuid(),
      reason: z.string().trim().min(1).max(500).optional(),
    })
    .strict(),
});

export type PlanItemCancel = z.infer<typeof planItemCancel.payload>;

export const planReorder = defineCommand({
  type: 'plan.reorder',
  description: 'Put the items of a plan in a new order.',
  permission: 'plan.write',
  risk: 'R2',
  payload: z
    .object({
      planId: z.string().uuid(),
      /** The plan version the new order was made against. */
      version: z.number().int().positive(),
      /** Every item of the plan, in the new order. */
      itemIds: z.array(z.string().uuid()).min(1).max(200),
    })
    .strict()
    .refine((payload) => new Set(payload.itemIds).size === payload.itemIds.length, {
      message: 'Each item may appear once.',
      path: ['itemIds'],
    }),
});

export type PlanReorder = z.infer<typeof planReorder.payload>;

const planDecision = z
  .object({
    planId: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const planAccept = defineCommand({
  type: 'plan.accept',
  description: 'Record that the patient accepted the plan.',
  permission: 'plan.write',
  risk: 'R2',
  payload: planDecision,
});

export const planCancel = defineCommand({
  type: 'plan.cancel',
  description: 'Cancel a plan. Its items stay on record.',
  permission: 'plan.write',
  risk: 'R2',
  payload: planDecision,
});

export type PlanDecision = z.infer<typeof planDecision>;

export const procedureStart = defineCommand({
  type: 'procedure.start',
  description: 'Start a procedure in an open session, from a planned item or ad hoc.',
  permission: 'procedure.write',
  risk: 'R2',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      /** Perform this planned item; procedure, tooth and surfaces come from it. */
      planItemId: z.string().uuid().optional(),
      procedureCode: procedureCode.optional(),
      tooth: tooth.optional(),
      surfaces: z.array(z.enum(SURFACES)).min(1).max(5).optional(),
      note: z.string().trim().min(1).max(500).optional(),
    })
    .strict()
    .refine((payload) => Boolean(payload.planItemId) !== Boolean(payload.procedureCode), {
      message: 'Give either a planned item or a procedure.',
      path: ['procedureCode'],
    })
    .refine((payload) => !payload.planItemId || (!payload.tooth && !payload.surfaces), {
      message: 'A planned item already has its tooth and surfaces.',
      path: ['tooth'],
    }),
});

export type ProcedureStart = z.infer<typeof procedureStart.payload>;

const procedureDecision = z
  .object({
    procedureId: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const procedureComplete = defineCommand({
  type: 'procedure.complete',
  description: 'Complete a procedure; its plan item is done and the chart is updated.',
  permission: 'procedure.write',
  risk: 'R2',
  payload: procedureDecision,
});

export const procedureCancel = defineCommand({
  type: 'procedure.cancel',
  description: 'Cancel a procedure that was started.',
  permission: 'procedure.write',
  risk: 'R2',
  payload: procedureDecision,
});

export type ProcedureDecision = z.infer<typeof procedureDecision>;

export const sessionSign = defineCommand({
  type: 'session.sign',
  description: 'Sign a completed session. Afterwards it changes only through amendments.',
  permission: 'session.sign',
  // R3: never by voice alone; the commit needs a click on screen (spec section H).
  risk: 'R3',
  payload: z.object({ sessionId: z.string().uuid() }).strict(),
});

export type SessionSign = z.infer<typeof sessionSign.payload>;

export const sessionAmend = defineCommand({
  type: 'session.amend',
  description: 'Correct a signed session: add a note or finding, record or retract a diagnosis.',
  permission: 'session.amend',
  risk: 'R3',
  payload: z
    .object({
      sessionId: z.string().uuid(),
      reason: z.string().trim().min(3).max(1000),
      /** Each action is checked against its own command and permission. */
      actions: z
        .array(
          z
            .object({
              type: z.enum(AMENDMENT_ACTIONS),
              payload: z.record(z.string(), z.unknown()),
            })
            .strict()
        )
        .min(1)
        .max(20),
    })
    .strict(),
});

export type SessionAmend = z.infer<typeof sessionAmend.payload>;

export const consentRecord = defineCommand({
  type: 'consent.record',
  description: 'Record that a patient gave or withdrew consent for one purpose.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      purpose: z.enum(CONSENT_PURPOSES),
      granted: z.boolean(),
    })
    .strict(),
});

export type ConsentRecord = z.infer<typeof consentRecord.payload>;

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** The file is stored before the command runs; the payload only describes it. */
export const imageAdd = defineCommand({
  type: 'image.add',
  description: 'Add an X-ray image to a patient.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      patientId: z.string().uuid(),
      imageId: z.string().uuid(),
      kind: z.enum(IMAGE_KINDS),
      contentType: z.enum(IMAGE_TYPES),
      width: z.number().int().min(IMAGE_LIMITS.minWidth).max(IMAGE_LIMITS.maxSide),
      height: z.number().int().min(IMAGE_LIMITS.minHeight).max(IMAGE_LIMITS.maxSide),
      byteSize: z.number().int().positive().max(IMAGE_LIMITS.originalBytes),
      sha256: sha256Hex,
      takenOn: z.iso.date().optional(),
    })
    .strict(),
});

export type ImageAdd = z.infer<typeof imageAdd.payload>;

export const imageRemove = defineCommand({
  type: 'image.remove',
  description: 'Take an image off a patient, for example one uploaded to the wrong patient.',
  permission: 'session.write',
  risk: 'R3',
  payload: z
    .object({ imageId: z.string().uuid(), reason: z.string().trim().min(3).max(500) })
    .strict(),
});

export type ImageRemove = z.infer<typeof imageRemove.payload>;

export const imageRead = defineCommand({
  type: 'image.read',
  description: 'Send a copy of an X-ray without patient details to the AI reader.',
  permission: 'session.write',
  risk: 'R2',
  payload: z
    .object({
      imageId: z.string().uuid(),
      copySha256: sha256Hex,
      copyWidth: z.number().int().positive(),
      copyHeight: z.number().int().positive(),
      /** Staff looked at the copy and saw no name, number or date of birth. */
      detailsHidden: z.literal(true),
    })
    .strict(),
});

export type ImageRead = z.infer<typeof imageRead.payload>;

/** A line that keeps, changes or refuses the AI's draft, or adds to it. */
const reviewLine = {
  /** Leave out for one the dentist adds. */
  suggestionId: z.string().uuid().optional(),
  /** Whether a kept line was approved or corrected follows from comparing it with the draft. */
  rejected: z.literal(true).optional(),
  tooth,
};

export const imageReview = defineCommand({
  type: 'image.review',
  description: "Finish the 3D model of an X-ray: the dentist's findings and tooth positions.",
  // Dentists only, like confirming a diagnosis.
  permission: 'diagnosis.write',
  risk: 'R3',
  payload: z
    .object({
      imageId: z.string().uuid(),
      /** The draft that was reviewed; left out when there was none. */
      readingId: z.string().uuid().optional(),
      findings: z
        .array(
          z
            .object({
              ...reviewLine,
              code: z.enum(FINDING_CODES as [FindingCode, ...FindingCode[]]),
              surfaces: z.array(z.enum(SURFACES)).min(1).max(5).optional(),
              note: z.string().trim().min(1).max(300).optional(),
            })
            .strict()
        )
        .max(200),
      positions: z
        .array(
          z
            .object({
              ...reviewLine,
              tip: z.number().int().min(-MAX_TIP).max(MAX_TIP),
              level: z.enum(TOOTH_LEVELS),
            })
            .strict()
        )
        .max(52),
      /** The dentist looked at every tooth, not only at what the AI pointed out. */
      wholeMouthChecked: z.literal(true),
    })
    .strict()
    .superRefine((payload, context) => {
      const issue = (list: string, index: number, message: string) =>
        context.addIssue({ code: 'custom', path: [list, index], message });
      const kept = payload.findings.filter((each) => !each.rejected);
      const seen = new Set<string>();
      payload.findings.forEach((each, index) => {
        if (each.rejected) {
          if (!each.suggestionId) issue('findings', index, 'Only a suggestion can be rejected.');
          return;
        }
        const problem = findingProblem(each);
        if (problem) issue('findings', index, `Tooth ${each.tooth}: ${problem}`);
        const key = `${each.tooth} ${each.code}`;
        if (seen.has(key)) issue('findings', index, `Tooth ${each.tooth}: listed twice.`);
        seen.add(key);
        if (each.code === 'sound') issue('findings', index, 'A review lists only findings.');
        if (kept.some((other) => other.tooth === each.tooth && findingsConflict(each, other))) {
          issue('findings', index, `Tooth ${each.tooth}: these findings cannot both be true.`);
        }
      });
      const placed = new Set<string>();
      payload.positions.forEach((each, index) => {
        if (each.rejected) {
          if (!each.suggestionId) issue('positions', index, 'Only a suggestion can be rejected.');
          return;
        }
        if (placed.has(each.tooth)) issue('positions', index, `Tooth ${each.tooth}: placed twice.`);
        placed.add(each.tooth);
        if (kept.some((other) => other.tooth === each.tooth && isGap(other.code))) {
          issue('positions', index, `Tooth ${each.tooth}: a missing tooth has no position.`);
        }
      });
    }),
});

export type ImageReviewCommand = z.infer<typeof imageReview.payload>;

/**
 * From the public website. The route checks the form and encrypts the contact details before
 * this runs, so no command row ever holds a phone number or national ID.
 */
export const opgRequestSubmit = defineCommand({
  type: 'opg_request.submit',
  description: 'Receive an OPG, or a request for one, from a website visitor.',
  permission: 'site.intake',
  risk: 'R2',
  payload: z
    .object({
      requestId: z.string().uuid(),
      kind: z.enum(OPG_REQUEST_KINDS),
      locale: z.enum(SITE_LOCALES),
      consentVersion: z.literal(SITE_CONSENT_VERSION),
      retentionDays: z.number().int().positive(),
      contactEncrypted: z.string().min(1),
      phoneIndex: sha256Hex,
      image: z
        .object({
          contentType: z.enum(IMAGE_TYPES),
          width: z.number().int().min(IMAGE_LIMITS.minWidth).max(IMAGE_LIMITS.maxSide),
          height: z.number().int().min(IMAGE_LIMITS.minHeight).max(IMAGE_LIMITS.maxSide),
          byteSize: z.number().int().positive().max(SITE_IMAGE_BYTES),
          sha256: sha256Hex,
        })
        .strict()
        .optional(),
    })
    .strict()
    .refine((payload) => (payload.kind === 'upload') === (payload.image !== undefined), {
      message: 'An upload has an image, and a request has none.',
    }),
  // The command log is never deleted, and the contact details must be.
  redact: (payload) => ({
    ...payload,
    contactEncrypted: '[redacted]',
    phoneIndex: '[redacted]',
  }),
});

export type OpgRequestSubmit = z.infer<typeof opgRequestSubmit.payload>;

export const opgRequestClose = defineCommand({
  type: 'opg_request.close',
  description: 'Take a website request off the list, for example after calling the visitor.',
  permission: 'patient.write',
  risk: 'R2',
  payload: z.object({ requestId: z.string().uuid() }).strict(),
});

export type OpgRequestClose = z.infer<typeof opgRequestClose.payload>;

export const opgRequestAttach = defineCommand({
  type: 'opg_request.attach',
  description: "Add the OPG of a website request to a patient's record.",
  // The same as image.add, which it runs.
  permission: 'session.write',
  risk: 'R2',
  payload: z.object({ requestId: z.string().uuid(), patientId: z.string().uuid() }).strict(),
});

export type OpgRequestAttach = z.infer<typeof opgRequestAttach.payload>;

export const opgRequestPurge = defineCommand({
  type: 'opg_request.purge',
  description: 'Delete website requests whose retention period is over.',
  permission: 'site.intake',
  risk: 'R2',
  payload: z.object({}).strict(),
});

/** Keyed by type; a test checks every key matches its definition's type. */
export const COMMANDS = {
  'clinic.onboard': clinicOnboard,
  'clinic.update_settings': clinicUpdateSettings,
  'patient.create': patientCreate,
  'patient.update': patientUpdate,
  'history.add': historyAdd,
  'history.end': historyEnd,
  'session.start': sessionStart,
  'session.complete': sessionComplete,
  'finding.add': findingAdd,
  'tooth.adjust': toothAdjust,
  'perio.record': perioRecord,
  'note.add': noteAdd,
  'diagnosis.suggest': diagnosisSuggest,
  'diagnosis.record': diagnosisRecord,
  'diagnosis.confirm': diagnosisConfirm,
  'diagnosis.reject': diagnosisReject,
  'diagnosis.retract': diagnosisRetract,
  'plan.create': planCreate,
  'plan_item.add': planItemAdd,
  'plan_item.cancel': planItemCancel,
  'plan.reorder': planReorder,
  'plan.accept': planAccept,
  'plan.cancel': planCancel,
  'procedure.start': procedureStart,
  'procedure.complete': procedureComplete,
  'procedure.cancel': procedureCancel,
  'session.sign': sessionSign,
  'session.amend': sessionAmend,
  'consent.record': consentRecord,
  'image.add': imageAdd,
  'image.remove': imageRemove,
  'image.read': imageRead,
  'image.review': imageReview,
  'opg_request.submit': opgRequestSubmit,
  'opg_request.close': opgRequestClose,
  'opg_request.attach': opgRequestAttach,
  'opg_request.purge': opgRequestPurge,
} as const satisfies Record<string, CommandDefinition>;

export type CommandType = keyof typeof COMMANDS;

export function isCommandType(value: string): value is CommandType {
  return Object.hasOwn(COMMANDS, value);
}
