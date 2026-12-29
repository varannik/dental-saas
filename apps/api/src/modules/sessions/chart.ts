import { entriesAfter, type Surface } from '@dental/contracts';
import { uuidv7 } from '@dental/db';
import type { PoolClient } from '../../platform/db.js';
import type { ChartEntryRow } from './model.js';

/**
 * The event-sourced tooth chart. chart_events is the record; chart_entries holds what is true
 * now, often several findings per tooth. Every event updates the projection in the same
 * transaction, and rebuildChart re-derives the projection from the events alone. Which findings
 * a new one ends is decided in one place for both: entriesAfter in the contracts.
 */

export interface ChartPlace {
  tooth: string;
  /** Null for the whole tooth. */
  surface: string | null;
}

/** An entry as the rules see it: '' is how the table writes the whole tooth. */
const placed = <Row extends { surface: string }>(row: Row) => ({
  ...row,
  surface: (row.surface || null) as Surface | null,
});

/** Two people can record on one patient. What an event ends depends on the events before it. */
export async function lockChart(client: PoolClient, patientId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `chart ${patientId}`,
  ]);
}

/** Appends an event for one place and applies it to the projection. */
export async function recordChartEvent(
  client: PoolClient,
  event: ChartPlace & {
    clinicId: string;
    patientId: string;
    sessionId: string;
    findingId: string;
    /** Null when something ended: endedState, or else everything at the place. */
    state: string | null;
    endedState?: string;
  }
): Promise<void> {
  await lockChart(client, event.patientId);
  const { rows } = await client.query<{ recorded_at: Date }>(
    `INSERT INTO clinical.chart_events
       (id, clinic_id, patient_id, tooth, surface, state, ended_state, finding_id, session_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING recorded_at`,
    [
      uuidv7(),
      event.clinicId,
      event.patientId,
      event.tooth,
      event.surface,
      event.state,
      event.endedState ?? null,
      event.findingId,
      event.sessionId,
    ]
  );
  const before = (
    await client.query<{ tooth: string; surface: string; state: string }>(
      `SELECT tooth, surface, state FROM clinical.chart_entries
       WHERE patient_id = $1 AND tooth = $2`,
      [event.patientId, event.tooth]
    )
  ).rows.map(placed);
  const after = entriesAfter(before, { ...event, surface: event.surface as Surface | null });
  for (const { surface, state } of before.filter((entry) => !after.includes(entry))) {
    await client.query(
      `DELETE FROM clinical.chart_entries
       WHERE patient_id = $1 AND tooth = $2 AND surface = $3 AND state = $4`,
      [event.patientId, event.tooth, surface ?? '', state]
    );
  }
  if (event.state === null) return;
  await client.query(
    `INSERT INTO clinical.chart_entries
       (clinic_id, patient_id, tooth, surface, state, finding_id, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      event.clinicId,
      event.patientId,
      event.tooth,
      event.surface ?? '',
      event.state,
      event.findingId,
      rows[0]!.recorded_at,
    ]
  );
}

const ENTRY_ORDER = (a: ChartEntryRow, b: ChartEntryRow) => {
  const key = ({ tooth, surface, state }: ChartEntryRow) => `${tooth} ${surface} ${state}`;
  return key(a) < key(b) ? -1 : 1;
};

/** The chart as the events say it is: all of them, played again in order. */
export async function chartFromEvents(
  client: PoolClient,
  patientId: string
): Promise<ChartEntryRow[]> {
  const { rows } = await client.query<
    Omit<ChartEntryRow, 'state'> & {
      state: string | null;
      ended_state: string | null;
      rule: number;
    }
  >(
    `SELECT e.tooth, coalesce(e.surface, '') AS surface, e.state, e.ended_state, e.rule,
            e.finding_id, e.recorded_at AS updated_at, f.note, f.value
     FROM clinical.chart_events AS e JOIN clinical.findings AS f ON f.id = e.finding_id
     WHERE e.patient_id = $1 ORDER BY e.seq`,
    [patientId]
  );
  let entries: (Omit<ChartEntryRow, 'surface'> & { surface: Surface | null })[] = [];
  for (const { ended_state, rule, ...row } of rows) {
    const { state, ...rest } = placed(row);
    entries =
      rule === 1
        ? // Before migration 0018 every event replaced what was at its place, and only there.
          entries.filter((entry) => entry.tooth !== rest.tooth || entry.surface !== rest.surface)
        : entriesAfter(entries, { ...rest, state, endedState: ended_state });
    if (state !== null) entries.push({ ...rest, state });
  }
  return entries.map((entry) => ({ ...entry, surface: entry.surface ?? '' })).sort(ENTRY_ORDER);
}

export async function readChart(client: PoolClient, patientId: string): Promise<ChartEntryRow[]> {
  const { rows } = await client.query<ChartEntryRow>(
    `SELECT e.tooth, e.surface, e.state, e.finding_id, e.updated_at, f.note,
            f.value
     FROM clinical.chart_entries AS e JOIN clinical.findings AS f ON f.id = e.finding_id
     WHERE e.patient_id = $1`,
    [patientId]
  );
  return rows.sort(ENTRY_ORDER);
}

/** Replaces the patient's projection with one derived from the events alone. */
export async function rebuildChart(
  client: PoolClient,
  clinicId: string,
  patientId: string
): Promise<ChartEntryRow[]> {
  const derived = await chartFromEvents(client, patientId);
  await client.query('DELETE FROM clinical.chart_entries WHERE patient_id = $1', [patientId]);
  for (const entry of derived) {
    await client.query(
      `INSERT INTO clinical.chart_entries
         (clinic_id, patient_id, tooth, surface, state, finding_id, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        clinicId,
        patientId,
        entry.tooth,
        entry.surface,
        entry.state,
        entry.finding_id,
        entry.updated_at,
      ]
    );
  }
  return derived;
}
