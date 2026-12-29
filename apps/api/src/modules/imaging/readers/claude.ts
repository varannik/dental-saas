import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { createHash } from 'node:crypto';
import {
  answerSchema,
  ReaderFailure,
  type ReaderResult,
  type ReadingInput,
  type XrayReader,
} from './types.js';

/** Reads panoramic X-rays with Claude (Anthropic Messages API). */

/** Raise it whenever the instructions or the answer's shape change. */
export const PROMPT_VERSION = 1;

export const INSTRUCTIONS = `You help a dentist by drafting a first look at a panoramic dental X-ray (OPG). A dentist checks every suggestion against the image, so a missed or doubtful finding costs less than an invented one. Suggest only what you can see.

How to read the image:
- It is shown the usual way: the patient's right is on the left side of the image.
- Name teeth with FDI two-digit numbers. Upper right is 11 to 18, upper left 21 to 28, lower left 31 to 38, lower right 41 to 48, counted from the midline. Baby teeth are 51 to 55, 61 to 65, 71 to 75 and 81 to 85.
- Find the midline first, then count outwards. When a tooth is missing, do not shift the numbers of the teeth behind it.

What to suggest, with these codes:
- missing: no tooth and no implant at that place. A tooth still inside the bone is not missing.
- impacted: an unerupted tooth that is blocked or tipped.
- implant: a metal implant in the bone.
- crown: a full artificial crown.
- root_canal_treated: filling material inside the root canals.
- restoration: a filling in the crown of the tooth.
- caries: only a clear, large dark defect. Early decay cannot be judged on this kind of image, so leave it out.
- watch: something else a dentist should look at, such as a dark area at a root tip. Say what in the note.

Do not list healthy teeth. Do not comment on gum disease or bone loss, and do not suggest treatment.

For each suggestion:
- certainty: high when it is unmistakable, medium when it is likely, low when the dentist should look closely. Use low when you are unsure of the tooth number.
- box: the area in pixels of this image, from its top left corner, tightly around the tooth or, for a missing tooth, around the gap. Use null when you cannot place it.
- note: a few plain words when they help, otherwise null.

quality: good, limited when parts cannot be judged, or unusable when this is not a panoramic dental X-ray or cannot be read. For unusable, return no suggestions.

Black rectangles cover private details. Ignore them, and do not repeat any name, number or date you see.`;

const format = betaZodOutputFormat(answerSchema);
const FINGERPRINT = createHash('sha256')
  .update(JSON.stringify([INSTRUCTIONS, format.schema]))
  .digest('hex');

export interface ClaudeReaderOptions {
  apiKey: string;
  model: string;
  /** For tests. */
  fetch?: typeof fetch;
}

export class ClaudeXrayReader implements XrayReader {
  readonly id = 'claude';
  readonly label = 'Anthropic Claude';
  readonly external = true;
  private readonly client: Anthropic;

  constructor(private readonly options: ClaudeReaderOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      timeout: 240_000,
      // The queue retries later; one quick retry covers a dropped connection.
      maxRetries: 1,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async read(copy: ReadingInput, signal: AbortSignal): Promise<ReaderResult> {
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.client.beta.messages.create(
        {
          model: this.options.model,
          max_tokens: 16_000,
          output_config: { effort: 'high', format },
          // When a safety filter declines by mistake, another Claude model answers instead.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: INSTRUCTIONS,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: 'image/jpeg',
                    data: copy.jpeg.toString('base64'),
                  },
                  // A silent resize would shift every position.
                  transformations: { oversized_image: 'error' },
                },
                {
                  type: 'text',
                  text: `The image is ${copy.width} pixels wide and ${copy.height} pixels high.`,
                },
              ],
            },
          ],
        },
        { signal }
      );
    } catch (error) {
      throw toFailure(error);
    }
    return {
      model: message.model,
      promptVersion: PROMPT_VERSION,
      promptFingerprint: FINGERPRINT,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      answer: toAnswer(message),
    };
  }
}

function toAnswer(message: Anthropic.Beta.BetaMessage): unknown {
  if (message.stop_reason === 'refusal') {
    throw new ReaderFailure('refused', 'The model declined to read the image.');
  }
  const text = message.content.filter((block) => block.type === 'text').at(-1);
  if (message.stop_reason !== 'end_turn' || !text) {
    throw new ReaderFailure('unusable_output', `The answer stopped early: ${message.stop_reason}.`);
  }
  try {
    return JSON.parse(text.text) as unknown;
  } catch {
    throw new ReaderFailure('unusable_output', 'The answer is not valid JSON.');
  }
}

/** The provider's own message can repeat the request, so only its status is kept. */
function toFailure(error: unknown): ReaderFailure {
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new ReaderFailure('not_configured', `The provider refused the key (${error.status}).`);
  }
  if (error instanceof Anthropic.APIError) {
    const { status } = error;
    const retry = status === undefined || status === 408 || status === 429 || status >= 500;
    return new ReaderFailure(
      'provider_unavailable',
      `The provider answered ${status ?? 'nothing'}.`,
      retry
    );
  }
  return new ReaderFailure('provider_unavailable', 'The provider could not be reached.', true);
}
