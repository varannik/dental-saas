import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { createHash } from 'node:crypto';
import {
  answerSchema,
  ReaderFailure,
  type ReaderResult,
  type ReadingInput,
  type ReadingExample,
  type XrayReader,
} from './types.js';

/** Reads panoramic X-rays with Claude (Anthropic Messages API). */

/** Raise it whenever the instructions or the answer's shape change. */
export const PROMPT_VERSION = 3;

export const INSTRUCTIONS = `You help a dentist by drafting a first look at a panoramic dental X-ray (OPG). A dentist checks every suggestion against the image, so a missed or doubtful finding costs less than an invented one. Suggest only what you can see.

How to read the image:
- It is shown the usual way: the patient's right is on the left side of the image.
- Name teeth with FDI two-digit numbers. Upper right is 11 to 18, upper left 21 to 28, lower left 31 to 38, lower right 41 to 48, counted from the midline. Baby teeth are 51 to 55, 61 to 65, 71 to 75 and 81 to 85.
- Find the midline first, then count outwards. When a tooth is missing, do not shift the numbers of the teeth behind it.

What to suggest, with these codes:
- missing: no tooth and no implant at that place. A tooth still inside the bone is not missing.
- impacted: an unerupted tooth that is blocked or tipped.
- unerupted: a tooth still inside the bone that is neither blocked nor tipped.
- retained_root: a root left in the bone without its crown.
- supernumerary: an extra tooth. Give the number of the tooth it is closest to.
- implant: a metal implant in the bone.
- crown: a full artificial crown.
- pontic: the hanging tooth of a bridge, with no root or implant under it. Do not list it as missing too.
- root_canal_treated: filling material inside the root canals.
- post: a metal post in a root canal.
- restoration: a filling in the crown of the tooth.
- caries: only a clear, large dark defect. Early decay cannot be judged on this kind of image, so leave it out.
- periapical_lesion: a clear dark area around a root tip. Roots near the sinus and the nerve openings can look like this, so use low when it could be one of them.
- bone_loss: the bone around a tooth is clearly lower than it should be. Name the teeth where it is worst, not the whole mouth.
- bone_lesion: a clear dark or white area in the jaw bone that is not at a root tip. Give the closest tooth.
- watch: something else a dentist should look at. Say what in the note.

One tooth can have several findings, such as crown, root_canal_treated and periapical_lesion. Give each its own line.

Do not list healthy teeth. Do not name a disease, and do not suggest treatment.

For each suggestion:
- certainty: high when it is unmistakable, medium when it is likely, low when the dentist should look closely. Use low when you are unsure of the tooth number.
- box: the area in pixels of this image, from its top left corner, tightly around the tooth or, for a missing tooth, around the gap. Use null when you cannot place it.
- note: a few plain words when they help, otherwise null.

positions: only teeth that clearly lean, or stand higher or lower than their neighbours, such as a tooth that tipped into a gap or a buried wisdom tooth. Leave out every tooth that stands normally, and every missing one.
- tip: rough degrees, from -90 to 90. Positive when the crown leans towards the midline, negative when it leans away from it.
- level: above when it stands past its neighbours, in_line, below when it does not reach them, or buried when it lies in the bone.

quality: good, limited when parts cannot be judged, or unusable when this is not a panoramic dental X-ray or cannot be read. For unusable, return no suggestions and no positions.

Earlier X-rays may come first, each with the answer a dentist of this clinic settled on. Learn from them how this clinic numbers teeth and what it counts as a finding. They show other patients: never carry a finding over from one of them.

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
            ...copy.examples.flatMap(asTurns),
            {
              role: 'user',
              content: [...show(copy), ...lessonsOf(copy)],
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

function show(
  image: Pick<ReadingInput, 'jpeg' | 'width' | 'height'>
): Anthropic.Beta.BetaContentBlockParam[] {
  return [
    {
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: image.jpeg.toString('base64') },
      // A silent resize would shift every position.
      transformations: { oversized_image: 'error' },
    },
    {
      type: 'text',
      text: `The image is ${image.width} pixels wide and ${image.height} pixels high.`,
    },
  ];
}

/** A worked example: the question as it was asked, and the answer the dentist settled on. */
function asTurns(example: ReadingExample): Anthropic.Beta.BetaMessageParam[] {
  return [
    { role: 'user', content: show(example) },
    { role: 'assistant', content: JSON.stringify(example.answer) },
  ];
}

function lessonsOf({ lessons }: ReadingInput): Anthropic.Beta.BetaTextBlockParam[] {
  if (lessons.length === 0) return [];
  const lines = lessons.map(
    ({ code, approved, corrected, rejected, added }) =>
      `- ${code}: ${approved} kept, ${corrected} corrected, ${rejected} rejected, ${added} missed`
  );
  return [
    {
      type: 'text',
      text: `What dentists of this clinic did with your earlier drafts. Be stricter where many were rejected and look harder where many were missed:\n${lines.join('\n')}`,
    },
  ];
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
