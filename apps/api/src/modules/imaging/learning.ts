import {
  XRAY_FINDING_CODES,
  type Certainty,
  type ImageBox,
  type LearningCount,
  type LearningOverview,
  type ReviewDecision,
  type ToothLevel,
  type XrayFindingCode,
} from '@dental/contracts';
import type { PoolClient } from '../../platform/db.js';
import type { ReaderAnswer } from './readers/types.js';

/**
 * Learning without training (ADR 0012). No model is changed: earlier X-rays that a dentist of
 * this clinic checked go along with a new one as worked examples, with a short count of what
 * dentists tend to change. Everything here runs inside one clinic's row-level security, so
 * clinics never see each other's examples.
 */

/** Fewer decisions than this say nothing about a kind of finding. */
const MIN_DECISIONS = 5;
/** Among this many of the newest reviews, the ones with corrections teach most. */
const RECENT = 30;

/**
 * Reviews that may leave as examples: the patient still agrees to both purposes, the image is
 * still there, and a copy without patient details exists.
 */
const USABLE = `
  SELECT v.id, v.seq, r.id AS reading_id, r.image_id, r.copy_sha256, r.copy_width, r.copy_height,
         r.quality
  FROM clinical.image_reviews AS v
  JOIN clinical.images AS i ON i.id = v.image_id AND i.removed_at IS NULL
  JOIN clinical.image_readings AS r ON r.id = v.reading_id AND r.quality <> 'unusable'
  WHERE (
    SELECT count(*) FROM (
      SELECT DISTINCT ON (c.purpose) c.purpose, c.granted FROM clinical.consents AS c
      WHERE c.patient_id = v.patient_id ORDER BY c.purpose, c.seq DESC
    ) AS latest WHERE latest.granted AND latest.purpose IN ('ai_image_analysis', 'ai_training')
  ) = 2`;

export interface ExampleRef {
  reviewId: string;
  imageId: string;
  sha256: string;
  width: number;
  height: number;
  answer: ReaderAnswer;
}

interface UsableRow {
  id: string;
  image_id: string;
  copy_sha256: string;
  copy_width: number;
  copy_height: number;
  quality: ReaderAnswer['quality'];
}

export async function findExamples(client: PoolClient, limit: number): Promise<ExampleRef[]> {
  if (limit === 0) return [];
  const { rows } = await client.query<UsableRow>(
    `SELECT * FROM (${USABLE} ORDER BY v.seq DESC LIMIT ${RECENT}) AS u
     ORDER BY EXISTS (
       SELECT 1 FROM clinical.image_review_findings AS f
       WHERE f.review_id = u.id AND f.decision <> 'approved'
     ) DESC, u.seq DESC
     LIMIT $1`,
    [limit]
  );
  const examples: ExampleRef[] = [];
  // The oldest first, so the newest stands next to the question.
  for (const row of rows.reverse()) {
    examples.push({
      reviewId: row.id,
      imageId: row.image_id,
      sha256: row.copy_sha256,
      width: row.copy_width,
      height: row.copy_height,
      answer: await correctAnswer(client, row),
    });
  }
  return examples;
}

/** The answer the reader should have given. A dentist's own notes stay in the clinic. */
async function correctAnswer(client: PoolClient, row: UsableRow): Promise<ReaderAnswer> {
  const findings = await client.query<{
    tooth: string;
    code: XrayFindingCode;
    decision: ReviewDecision;
    certainty: Certainty | null;
    note: string | null;
    x: number | null;
    y: number | null;
    width: number | null;
    height: number | null;
  }>(
    `SELECT f.tooth, f.code, f.decision, s.certainty, s.note,
            s.box_x AS x, s.box_y AS y, s.box_width AS width, s.box_height AS height
     FROM clinical.image_review_findings AS f
     LEFT JOIN clinical.image_suggestions AS s ON s.id = f.suggestion_id
     WHERE f.review_id = $1 AND f.decision <> 'rejected'
       -- What the dentist saw in the mouth cannot be learned from an X-ray.
       AND f.code = ANY($2)
     ORDER BY f.tooth, f.code`,
    [row.id, XRAY_FINDING_CODES]
  );
  const positions = await client.query<{
    tooth: string;
    tip: number;
    level: ToothLevel;
    decision: ReviewDecision;
    certainty: Certainty | null;
  }>(
    `SELECT p.tooth, p.tip, p.level, p.decision, s.certainty
     FROM clinical.image_review_positions AS p
     LEFT JOIN clinical.image_position_suggestions AS s ON s.id = p.suggestion_id
     WHERE p.review_id = $1 AND p.decision <> 'rejected' ORDER BY p.tooth`,
    [row.id]
  );
  const certainty = (each: { decision: ReviewDecision; certainty: Certainty | null }) =>
    each.decision === 'approved' ? (each.certainty ?? 'high') : 'high';
  const pixels = (box: ImageBox) => ({
    left: Math.round(box.x * row.copy_width),
    top: Math.round(box.y * row.copy_height),
    right: Math.round((box.x + box.width) * row.copy_width),
    bottom: Math.round((box.y + box.height) * row.copy_height),
  });
  return {
    quality: row.quality,
    suggestions: findings.rows.map((each) => ({
      tooth: each.tooth,
      code: each.code,
      certainty: certainty(each),
      box: each.x === null ? null : pixels(each as ImageBox),
      note: each.decision === 'approved' ? each.note : null,
    })),
    positions: positions.rows.map((each) => ({
      tooth: each.tooth,
      tip: each.tip,
      level: each.level,
      certainty: certainty(each),
    })),
  };
}

async function countDecisions(client: PoolClient, onlyUsable: boolean): Promise<LearningCount[]> {
  // A corrected line counts for the kind the AI drafted.
  const { rows } = await client.query<LearningCount>(
    `SELECT coalesce(s.code, f.code) AS code,
            count(*) FILTER (WHERE f.decision = 'approved')::int AS approved,
            count(*) FILTER (WHERE f.decision = 'corrected')::int AS corrected,
            count(*) FILTER (WHERE f.decision = 'rejected')::int AS rejected,
            count(*) FILTER (WHERE f.decision = 'added')::int AS added
     FROM clinical.image_review_findings AS f
     JOIN clinical.image_reviews AS v ON v.id = f.review_id
     LEFT JOIN clinical.image_suggestions AS s ON s.id = f.suggestion_id
     -- Without a draft there was nothing to agree with or to miss.
     WHERE v.reading_id IS NOT NULL
       ${onlyUsable ? `AND v.id IN (SELECT id FROM (${USABLE}) AS u)` : ''}
     GROUP BY 1`
  );
  return XRAY_FINDING_CODES.flatMap((code) => rows.filter((row) => row.code === code));
}

/** What dentists change, in one line per kind of finding. Numbers only. */
export async function findLessons(client: PoolClient): Promise<LearningCount[]> {
  return (await countDecisions(client, true)).filter(
    (each) => each.approved + each.corrected + each.rejected + each.added >= MIN_DECISIONS
  );
}

export async function readLearning(
  client: PoolClient,
  examplesPerReading: number
): Promise<LearningOverview> {
  const reviews = await client.query<{ all: number; usable: number }>(
    `SELECT (SELECT count(*)::int FROM clinical.image_reviews) AS all,
            (SELECT count(*)::int FROM (${USABLE}) AS u) AS usable`
  );
  const agreement = await client.query<{ helped: boolean; kept: number; drafted: number }>(
    `SELECT r.example_review_ids <> '{}' AS helped,
            count(*) FILTER (WHERE f.decision = 'approved')::int AS kept,
            count(*)::int AS drafted
     FROM clinical.image_review_findings AS f
     JOIN clinical.image_reviews AS v ON v.id = f.review_id
     JOIN clinical.image_readings AS r ON r.id = v.reading_id
     WHERE f.decision <> 'added' GROUP BY 1`
  );
  const of = (helped: boolean) => {
    const row = agreement.rows.find((each) => each.helped === helped);
    return { kept: row?.kept ?? 0, drafted: row?.drafted ?? 0 };
  };
  return {
    reviews: reviews.rows[0]!.all,
    examples: reviews.rows[0]!.usable,
    examplesPerReading,
    findings: await countDecisions(client, false),
    agreement: { withExamples: of(true), withoutExamples: of(false) },
  };
}
