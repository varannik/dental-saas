import {
  inRecordingOrder,
  imageReview,
  type ImageReview,
  type ImageReviewCommand,
  type ReviewDecision,
  type ReviewedFinding,
  type ReviewedPosition,
} from '@dental/contracts';
import { uuidv7 } from '@dental/db';
import type { AuditChange } from '../audit/chain.js';
import type { HandlerContext, HandlerOutcome } from '../commands/bus.js';
import { readChart } from '../sessions/chart.js';
import { addFinding, completeSession, startSession } from '../sessions/commands.js';
import { activePatient, currentImage, refuse } from './guards.js';
import { readReadings } from './model.js';

/**
 * A dentist finishes the 3D model of an X-ray. What the dentist keeps enters the record through
 * finding.add, inside a visit like every other finding; the draft and what became of each line
 * are kept beside it.
 */

const COMPLAINT = 'X-ray review';

/** Every line of the draft needs an answer, so nothing the AI said is passed over in silence. */
function decided<Draft extends { id: string }>(
  drafts: Draft[],
  lines: { suggestionId?: string; tooth: string }[]
): (line: { suggestionId?: string }) => Draft | null {
  const answered = lines.flatMap((line) => line.suggestionId ?? []);
  if (new Set(answered).size !== answered.length) throw refuse('A suggestion is answered twice.');
  if (answered.some((id) => !drafts.some((draft) => draft.id === id))) {
    throw refuse('A suggestion does not belong to this X-ray.');
  }
  if (answered.length !== drafts.length) {
    throw refuse('Approve, correct or reject every suggestion first.');
  }
  return (line) => drafts.find((draft) => draft.id === line.suggestionId) ?? null;
}

const decisionOf = (rejected: true | undefined, draft: unknown, same: boolean): ReviewDecision =>
  rejected ? 'rejected' : !draft ? 'added' : same ? 'approved' : 'corrected';

export async function reviewImage(
  context: HandlerContext,
  payload: ImageReviewCommand
): Promise<HandlerOutcome<ImageReview & { patientId: string }>> {
  const { client, actor } = context;
  const image = await currentImage(client, payload.imageId);
  await activePatient(client, image.patient_id);
  const earlier = await client.query('SELECT 1 FROM clinical.image_reviews WHERE image_id = $1', [
    image.id,
  ]);
  if (earlier.rowCount) {
    throw refuse('This X-ray is already reviewed. Record later changes in a session.');
  }
  const latest = (await readReadings(client, [image.id]))[0]?.reading;
  if (latest?.status === 'queued' || latest?.status === 'running') {
    throw refuse('The AI is still reading this X-ray. Wait until that has finished.');
  }
  const reading = latest?.status === 'done' ? latest : null;
  if (reading?.id !== payload.readingId) {
    throw refuse('The AI draft has changed. Reload the page and check it again.');
  }
  const findingDraft = decided(reading?.suggestions ?? [], payload.findings);
  const positionDraft = decided(reading?.positions ?? [], payload.positions);

  const audit: AuditChange[] = [];
  let visit: { id: string; opened: boolean } | null = null;
  /** The open visit, or one of its own that is completed at the end and still needs signing. */
  const visitId = async (): Promise<string> => {
    if (!visit) {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM clinical.clinical_sessions WHERE patient_id = $1 AND status = 'open'`,
        [image.patient_id]
      );
      if (rows[0]) visit = { id: rows[0].id, opened: false };
      else {
        const started = await startSession(context, {
          patientId: image.patient_id,
          chiefComplaint: COMPLAINT,
        });
        audit.push(...started.audit);
        visit = { id: started.result.id, opened: true };
      }
    }
    return visit.id;
  };

  const findings: (ReviewedFinding & { suggestionId: string | null; findingIds: string[] })[] = [];
  const ordered = inRecordingOrder(payload.findings);
  for (const line of ordered) {
    const draft = findingDraft(line);
    const decision = decisionOf(
      line.rejected,
      draft,
      draft?.tooth === line.tooth && draft.code === line.code
    );
    // A rejected line keeps what the AI said, whatever the screen sent.
    const { tooth, code } = line.rejected && draft ? draft : line;
    const surfaces = line.rejected ? [] : (line.surfaces ?? []);
    let findingIds: string[] = [];
    if (!line.rejected) {
      const chart = await readChart(client, image.patient_id);
      const places = surfaces.length ? surfaces : [''];
      const charted = places.map((place) =>
        chart.find(
          (entry) => entry.tooth === tooth && entry.surface === place && entry.state === code
        )
      );
      // What the chart already says is not recorded a second time.
      const known = charted.flatMap((entry) => entry?.finding_id ?? []);
      if (known.length === places.length) findingIds = known;
      else {
        const added = await addFinding(context, {
          sessionId: await visitId(),
          tooth,
          code,
          ...(surfaces.length ? { surfaces } : {}),
          ...(line.note ? { note: line.note } : {}),
        });
        audit.push(...added.audit);
        findingIds = added.result.findings.map((finding) => finding.id);
      }
    }
    findings.push({
      id: uuidv7(),
      decision,
      tooth,
      code,
      surfaces,
      note: line.rejected ? null : (line.note ?? null),
      suggested: draft && { tooth: draft.tooth, code: draft.code },
      suggestionId: draft?.id ?? null,
      findingIds,
    });
  }

  // Back in the order of the screen.
  const listed = payload.findings.map((line) => findings[ordered.indexOf(line)]!);

  const positions: (ReviewedPosition & { suggestionId: string | null })[] = payload.positions.map(
    (line) => {
      const draft = positionDraft(line);
      const { tooth, tip, level } = line.rejected && draft ? draft : line;
      const same = draft?.tooth === tooth && draft.tip === tip && draft.level === level;
      return {
        id: uuidv7(),
        decision: decisionOf(line.rejected, draft, same),
        ...{ tooth, tip, level },
        suggested: draft && { tooth: draft.tooth, tip: draft.tip, level: draft.level },
        suggestionId: draft?.id ?? null,
      };
    }
  );

  // Read again through a function: TypeScript does not see the assignment inside visitId.
  const used = ((): { id: string; opened: boolean } | null => visit)();
  if (used?.opened) audit.push(...(await completeSession(context, { sessionId: used.id })).audit);

  const id = uuidv7();
  const saved = await client.query<{ reviewed_at: Date }>(
    `INSERT INTO clinical.image_reviews
       (id, clinic_id, patient_id, image_id, reading_id, session_id, reviewed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING reviewed_at`,
    [
      id,
      actor.clinicId,
      image.patient_id,
      image.id,
      reading?.id ?? null,
      used?.id ?? null,
      actor.userId,
    ]
  );
  for (const each of listed) {
    await client.query(
      `INSERT INTO clinical.image_review_findings
         (id, clinic_id, review_id, suggestion_id, decision, tooth, code, surfaces, note, finding_ids)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        each.id,
        actor.clinicId,
        id,
        each.suggestionId,
        each.decision,
        each.tooth,
        each.code,
        each.surfaces,
        each.note,
        each.findingIds,
      ]
    );
  }
  for (const each of positions) {
    await client.query(
      `INSERT INTO clinical.image_review_positions
         (id, clinic_id, review_id, suggestion_id, decision, tooth, tip, level)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        each.id,
        actor.clinicId,
        id,
        each.suggestionId,
        each.decision,
        each.tooth,
        each.tip,
        each.level,
      ]
    );
  }

  const count = (decision: ReviewDecision) =>
    [...findings, ...positions].filter((each) => each.decision === decision).length;
  audit.push({
    action: imageReview.type,
    entity: 'image_review',
    entityId: id,
    before: null,
    after: {
      patientId: image.patient_id,
      imageId: image.id,
      readingId: reading?.id,
      sessionId: used?.id,
      approved: count('approved'),
      corrected: count('corrected'),
      rejected: count('rejected'),
      added: count('added'),
      wholeMouthChecked: true,
    },
  });
  return {
    result: {
      id,
      patientId: image.patient_id,
      imageId: image.id,
      readingId: reading?.id ?? null,
      sessionId: used?.id ?? null,
      reviewedAt: saved.rows[0]!.reviewed_at.toISOString(),
      reviewedBy: actor.userId,
      findings: listed.map(({ suggestionId: _s, findingIds: _f, ...rest }) => rest),
      positions: positions.map(({ suggestionId: _s, ...rest }) => rest),
    },
    audit,
  };
}
