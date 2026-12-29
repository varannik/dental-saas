import type { FastifyBaseLogger } from 'fastify';
import { uuidv7 } from '@dental/db';
import { withClinic, type Pool, type PoolClient } from '../../platform/db.js';
import { appendAudit } from '../audit/chain.js';
import { findExamples, findLessons, type ExampleRef } from './learning.js';
import { externalAiAllowed, readConsents } from './model.js';
import type { XrayReaderChoice } from './readers/index.js';
import {
  checkAnswer,
  ReaderFailure,
  type ReadingExample,
  type XrayReader,
} from './readers/types.js';
import type { ImageStore } from './store.js';

/**
 * Works through the queue of readings, one at a time. Jobs live in PostgreSQL, so a restart
 * loses none, and the database hands each job to one worker only.
 */

const MAX_ATTEMPTS = 3;
const RETRY_AFTER_SECONDS = 30;
const READ_TIMEOUT_MS = 5 * 60_000;

interface Claim {
  reading_id: string;
  clinic: string;
  attempt: number;
}

interface Job {
  image_id: string;
  patient_id: string;
  copy_sha256: string;
  copy_width: number;
  copy_height: number;
  removed: boolean;
}

export interface ReadingWorkerOptions {
  pool: Pool;
  store: ImageStore;
  choice: XrayReaderChoice;
  /** How many reviewed X-rays go along with a new one. */
  examplesPerReading: number;
  log: Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;
  /** How often to look for work nobody announced, such as a retry. */
  pollMs?: number;
}

export class ReadingWorker {
  private timer: NodeJS.Timeout | undefined;
  private working: Promise<void> | null = null;
  private again = false;
  private readonly stopping = new AbortController();

  constructor(private readonly options: ReadingWorkerOptions) {}

  start(): void {
    this.timer = setInterval(() => this.wake(), this.options.pollMs ?? 15_000);
    this.timer.unref();
    this.wake();
  }

  /** Call after a job was added. */
  wake(): void {
    if (this.stopping.signal.aborted) return;
    this.again = true;
    this.working ??= this.drain().finally(() => {
      this.working = null;
      if (this.again) this.wake();
    });
  }

  /** Resolves when the current jobs are finished. For tests. */
  async idle(): Promise<void> {
    while (this.working) await this.working;
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.stopping.abort();
    this.again = false;
    await this.working;
  }

  private async drain(): Promise<void> {
    this.again = false;
    try {
      while (!this.stopping.signal.aborted) {
        const { rows } = await this.options.pool.query<Claim>(
          'SELECT * FROM clinical.claim_image_reading()'
        );
        if (!rows[0]) return;
        await this.work(rows[0]);
      }
    } catch (error) {
      // The job stays in the queue; the next look at it tries again.
      this.options.log.error({ err: error }, 'the reading queue stopped');
    }
  }

  private async work(claim: Claim): Promise<void> {
    const { choice, log } = this.options;
    try {
      if (claim.attempt > MAX_ATTEMPTS) {
        throw new ReaderFailure('provider_unavailable', 'Too many attempts.');
      }
      if (!choice.reader) throw new ReaderFailure('not_configured', 'No reader is set up.');
      await this.read(claim, choice.reader);
      log.info({ readingId: claim.reading_id }, 'image read');
    } catch (error) {
      if (!(error instanceof ReaderFailure)) throw error;
      // A shutdown is not the reader's fault, so it does not count as an attempt.
      const stopped = error.retry && this.stopping.signal.aborted;
      const retry = stopped || (error.retry && claim.attempt < MAX_ATTEMPTS);
      log.warn({ readingId: claim.reading_id, reason: error.message, retry }, 'image not read');
      await this.settle(claim, async (client) => {
        if (retry) {
          await client.query(
            `UPDATE clinical.image_readings
             SET status = 'queued', not_before = now() + make_interval(secs => $2),
                 attempts = attempts - $3
             WHERE id = $1`,
            [claim.reading_id, stopped ? 0 : RETRY_AFTER_SECONDS * claim.attempt, stopped ? 1 : 0]
          );
          return;
        }
        await client.query(
          `UPDATE clinical.image_readings SET status = 'failed', error = $2, finished_at = now()
           WHERE id = $1`,
          [claim.reading_id, error.reason]
        );
        await this.audit(client, claim, { status: 'failed', error: error.reason });
      });
    }
  }

  private async read(claim: Claim, reader: XrayReader): Promise<void> {
    const { job, refs, lessons } = await withClinic(
      this.options.pool,
      claim.clinic,
      async (client) => {
        const { rows } = await client.query<Job>(
          `SELECT r.image_id, i.patient_id, r.copy_sha256, r.copy_width, r.copy_height,
                i.removed_at IS NOT NULL AS removed
         FROM clinical.image_readings AS r JOIN clinical.images AS i ON i.id = r.image_id
         WHERE r.id = $1`,
          [claim.reading_id]
        );
        const found = rows[0]!;
        // Asked again here: consent may have been withdrawn while the job waited.
        const consents = await readConsents(client, found.patient_id);
        if (
          found.removed ||
          !consents.ai_image_analysis?.granted ||
          (reader.external && !(await externalAiAllowed(client, claim.clinic)))
        ) {
          throw new ReaderFailure('not_allowed', 'Sending the image is no longer allowed.');
        }
        const examples = await findExamples(client, this.options.examplesPerReading);
        // Written down before anything leaves, so it is known even if the reading fails.
        await client.query(
          'UPDATE clinical.image_readings SET example_review_ids = $2 WHERE id = $1',
          [claim.reading_id, examples.map((each) => each.reviewId)]
        );
        return { job: found, refs: examples, lessons: await findLessons(client) };
      }
    );
    const jpeg = await this.options.store
      .get({ clinicId: claim.clinic, imageId: job.image_id, sha256: job.copy_sha256 })
      .catch(() => null);
    if (!jpeg) throw new ReaderFailure('file_missing', 'The copy is missing or damaged.');

    const result = await reader.read(
      {
        jpeg,
        width: job.copy_width,
        height: job.copy_height,
        examples: await this.load(claim, refs),
        lessons,
      },
      AbortSignal.any([this.stopping.signal, AbortSignal.timeout(READ_TIMEOUT_MS)])
    );
    const checked = checkAnswer(result.answer, job.copy_width, job.copy_height);

    await this.settle(claim, async (client) => {
      for (const each of checked.suggestions) {
        await client.query(
          `INSERT INTO clinical.image_suggestions
             (id, clinic_id, reading_id, tooth, code, certainty, box_x, box_y, box_width,
              box_height, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            uuidv7(),
            claim.clinic,
            claim.reading_id,
            each.tooth,
            each.code,
            each.certainty,
            each.box?.x ?? null,
            each.box?.y ?? null,
            each.box?.width ?? null,
            each.box?.height ?? null,
            each.note,
          ]
        );
      }
      for (const each of checked.positions) {
        await client.query(
          `INSERT INTO clinical.image_position_suggestions
             (id, clinic_id, reading_id, tooth, tip, level, certainty)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            uuidv7(),
            claim.clinic,
            claim.reading_id,
            each.tooth,
            each.tip,
            each.level,
            each.certainty,
          ]
        );
      }
      await client.query(
        `UPDATE clinical.image_readings
         SET status = 'done', finished_at = now(), reader = $2, model = $3, prompt_version = $4,
             prompt_fingerprint = $5, input_tokens = $6, output_tokens = $7, quality = $8,
             dropped = $9
         WHERE id = $1`,
        [
          claim.reading_id,
          reader.id,
          result.model,
          result.promptVersion,
          result.promptFingerprint,
          result.inputTokens,
          result.outputTokens,
          checked.quality,
          checked.dropped,
        ]
      );
      await this.audit(client, claim, {
        status: 'done',
        reader: reader.id,
        model: result.model,
        quality: checked.quality,
        suggestions: checked.suggestions.length,
        examples: refs.map((each) => each.reviewId),
      });
    });
  }

  /** An example whose file is damaged is left out; the new X-ray is what matters. */
  private async load(claim: Claim, refs: ExampleRef[]): Promise<ReadingExample[]> {
    const examples: ReadingExample[] = [];
    for (const { imageId, sha256, width, height, answer } of refs) {
      const jpeg = await this.options.store
        .get({ clinicId: claim.clinic, imageId, sha256 })
        .catch(() => null);
      if (jpeg) examples.push({ jpeg, width, height, answer });
      else this.options.log.warn({ imageId }, 'an example X-ray could not be opened');
    }
    return examples;
  }

  /** Stores an outcome, unless the job was handed to another worker in the meantime. */
  private async settle(claim: Claim, write: (client: PoolClient) => Promise<void>): Promise<void> {
    await withClinic(this.options.pool, claim.clinic, async (client) => {
      const mine = await client.query(
        `SELECT 1 FROM clinical.image_readings
         WHERE id = $1 AND status = 'running' AND attempts = $2 FOR UPDATE`,
        [claim.reading_id, claim.attempt]
      );
      if (mine.rowCount) await write(client);
    });
  }

  private audit(client: PoolClient, claim: Claim, after: Record<string, unknown>): Promise<void> {
    return appendAudit(
      client,
      { clinicId: claim.clinic, actorId: null, commandId: null, requestId: null, ip: null },
      [
        {
          action: 'image.reading_finished',
          entity: 'image_reading',
          entityId: claim.reading_id,
          before: { status: 'running' },
          after,
        },
      ]
    );
  }
}
