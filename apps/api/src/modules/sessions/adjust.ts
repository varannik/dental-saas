import { isGap, toothAdjust, type ToothAdjust, type ToothPosition } from '@dental/contracts';
import { uuidv7 } from '@dental/db';
import type { PoolClient } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import type { HandlerContext, HandlerOutcome } from '../commands/bus.js';
import { readReviewedPositions } from '../imaging/model.js';
import { readChart } from './chart.js';
import { openSession } from './model.js';

/**
 * The 3D model as the dentist changed it by hand (ADR 0015). Every change is a new row with who
 * made it and when. The numbers describe the picture, not the patient.
 */

interface AdjustmentRow {
  tooth: string;
  tip: number;
  turn: number;
  along: number;
  out: number;
  rise: number;
  crownWidth: number;
  crownHeight: number;
  rootLength: number;
  adjusted_at: Date;
  adjusted_by: string | null;
}

/** The newest adjustment of each tooth that was not taken back. */
async function readAdjustments(client: PoolClient, patientId: string): Promise<AdjustmentRow[]> {
  const { rows } = await client.query<AdjustmentRow>(
    `SELECT * FROM (
       SELECT DISTINCT ON (tooth) tooth, tip, turn, along, outwards AS out, rise,
              crown_width AS "crownWidth", crown_height AS "crownHeight",
              root_length AS "rootLength", adjusted_at, adjusted_by
       FROM clinical.tooth_adjustments WHERE patient_id = $1 ORDER BY tooth, seq DESC
     ) AS latest WHERE tip IS NOT NULL`,
    [patientId]
  );
  return rows;
}

/**
 * How the teeth of the 3D model stand: where the latest reviewed X-ray put them, or where a
 * dentist moved them later. A shape set by hand stays when a newer X-ray moves the tooth.
 */
export async function readPositions(
  client: PoolClient,
  patientId: string
): Promise<ToothPosition[]> {
  const placed = new Map<string, ToothPosition>();
  const reviewedAt = new Map<string, Date>();
  for (const { reviewed_at, ...position } of await readReviewedPositions(client, patientId)) {
    placed.set(position.tooth, position);
    reviewedAt.set(position.tooth, reviewed_at);
  }
  for (const row of await readAdjustments(client, patientId)) {
    const { tooth, tip, adjusted_at, adjusted_by, ...rest } = row;
    const { crownWidth, crownHeight, rootLength } = rest;
    const by = { adjustedAt: adjusted_at.toISOString(), adjustedBy: adjusted_by };
    const reviewed = reviewedAt.get(tooth);
    if (!reviewed || reviewed < adjusted_at) {
      placed.set(tooth, { tooth, tip, level: 'in_line', adjusted: { ...rest, ...by } });
    } else if ([crownWidth, crownHeight, rootLength].some((each) => each !== 100)) {
      const shape = { crownWidth, crownHeight, rootLength };
      placed.set(tooth, { ...placed.get(tooth)!, adjusted: { ...shape, ...by } });
    }
  }
  return [...placed.values()].sort((a, b) => (a.tooth < b.tooth ? -1 : 1));
}

export async function adjustTooth(
  { client, actor }: HandlerContext,
  { sessionId, tooth, adjustment }: ToothAdjust
): Promise<HandlerOutcome<{ positions: ToothPosition[] }>> {
  const session = await openSession(client, sessionId);
  const before = (await readAdjustments(client, session.patient_id)).find(
    (each) => each.tooth === tooth
  );
  if (!adjustment && !before) {
    throw new HttpProblem(422, 'domain_rule_violated', 'This tooth was not adjusted by hand.');
  }
  const chart = await readChart(client, session.patient_id);
  if (adjustment && chart.some((entry) => entry.tooth === tooth && isGap(entry.state))) {
    throw new HttpProblem(422, 'domain_rule_violated', 'A missing tooth cannot be adjusted.');
  }

  const id = uuidv7();
  await client.query(
    `INSERT INTO clinical.tooth_adjustments
       (id, clinic_id, session_id, patient_id, tooth, tip, turn, along, outwards, rise,
        crown_width, crown_height, root_length, adjusted_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      id,
      actor.clinicId,
      session.id,
      session.patient_id,
      tooth,
      adjustment?.tip ?? null,
      adjustment?.turn ?? null,
      adjustment?.along ?? null,
      adjustment?.out ?? null,
      adjustment?.rise ?? null,
      adjustment?.crownWidth ?? null,
      adjustment?.crownHeight ?? null,
      adjustment?.rootLength ?? null,
      actor.userId,
    ]
  );

  const numbers = ({ adjusted_at: _at, adjusted_by: _by, ...rest }: AdjustmentRow) => rest;
  return {
    result: { positions: await readPositions(client, session.patient_id) },
    audit: [
      {
        action: toothAdjust.type,
        entity: 'tooth_adjustment',
        entityId: id,
        before: before ? numbers(before) : null,
        after: {
          sessionId: session.id,
          patientId: session.patient_id,
          tooth,
          ...(adjustment ?? { takenBack: true }),
        },
      },
    ],
  };
}
