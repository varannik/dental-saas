import type { PoolClient } from '../../platform/db.js';
import { HttpProblem } from '../../platform/http-problem.js';
import { IMAGE_COLUMNS, type ImageRow } from './model.js';

/** What the imaging commands check first. */

export const refuse = (title: string) => new HttpProblem(422, 'domain_rule_violated', title);

export async function activePatient(client: PoolClient, patientId: string): Promise<void> {
  const { rows } = await client.query<{ status: string }>(
    'SELECT status FROM clinical.patients WHERE id = $1 FOR SHARE',
    [patientId]
  );
  if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Patient not found.');
  if (rows[0].status !== 'active') throw refuse('The patient is archived. Restore them first.');
}

/** Locked, so an image is not removed, read and reviewed at the same moment. */
export async function currentImage(client: PoolClient, imageId: string): Promise<ImageRow> {
  const { rows } = await client.query<ImageRow>(
    `SELECT ${IMAGE_COLUMNS} FROM clinical.images
     WHERE id = $1 AND removed_at IS NULL FOR UPDATE`,
    [imageId]
  );
  if (!rows[0]) throw new HttpProblem(404, 'not_found', 'Image not found.');
  return rows[0];
}
