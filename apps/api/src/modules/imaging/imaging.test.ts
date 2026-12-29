import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretBox } from '../../platform/secret-box.js';
import { fakeJpeg, fakePng } from '../../testing/images.js';
import { hasMetadata, inspectImage, sha256Of } from './image-file.js';
import { ClaudeXrayReader, INSTRUCTIONS } from './readers/claude.js';
import { readerFromConfig } from './readers/index.js';
import { checkAnswer, ReaderFailure, type ReadingInput } from './readers/types.js';
import { FileImageStore } from './store.js';

describe('inspectImage', () => {
  it('reads the type and size from the bytes', () => {
    expect(inspectImage(fakePng(2800, 1400))).toEqual({
      contentType: 'image/png',
      width: 2800,
      height: 1400,
    });
    expect(inspectImage(fakeJpeg(2500, 1250, { exif: 'Jane Doe' }))).toEqual({
      contentType: 'image/jpeg',
      width: 2500,
      height: 1250,
    });
  });

  it('refuses other files and damaged ones without reading past the end', () => {
    expect(inspectImage(Buffer.from('%PDF-1.7 not an image at all'))).toBeNull();
    expect(inspectImage(Buffer.alloc(0))).toBeNull();
    const jpeg = fakeJpeg(2500, 1250);
    for (let length = 0; length < 40; length++) inspectImage(jpeg.subarray(0, length));
    expect(inspectImage(jpeg.subarray(0, 12))).toBeNull();
  });

  it('notices metadata, where devices write names', () => {
    expect(hasMetadata(fakeJpeg(10, 10))).toBe(false);
    expect(hasMetadata(fakeJpeg(10, 10, { exif: 'Jane Doe' }))).toBe(true);
  });
});

describe('FileImageStore', () => {
  let root = '';
  const box = SecretBox.development();
  const bytes = Buffer.from('the original image');
  const ref = {
    clinicId: '0192f3a1-7c1e-7d7a-9b0e-3d2a4c5e6f70',
    imageId: '0192f3a1-7c1e-7d7a-9b0e-3d2a4c5e6f71',
    sha256: sha256Of(bytes),
  };
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'images-'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const path = () => join(root, ref.clinicId, ref.imageId, ref.sha256);

  it('keeps files encrypted and returns them unchanged', async () => {
    const store = new FileImageStore(root, box);
    await store.put(ref, bytes);
    await store.put(ref, bytes);
    expect((await readFile(path())).includes(bytes)).toBe(false);
    expect(await store.get(ref)).toEqual(bytes);
    expect(await readdir(join(root, ref.clinicId, ref.imageId))).toEqual([ref.sha256]);
    await store.remove(ref);
    expect(await store.get(ref)).toBeNull();
  });

  it('refuses a changed file, a moved file and another key', async () => {
    const store = new FileImageStore(root, box);
    await store.put(ref, bytes);
    const sealed = await readFile(path());
    const other = { ...ref, imageId: '0192f3a1-7c1e-7d7a-9b0e-3d2a4c5e6f72' };
    await store.put(other, bytes);
    await writeFile(join(root, other.clinicId, other.imageId, other.sha256), sealed);
    await expect(store.get(other)).rejects.toThrow();
    const wrongKey = SecretBox.fromBase64(Buffer.alloc(32, 7).toString('base64'));
    await expect(new FileImageStore(root, wrongKey).get(ref)).rejects.toThrow();
    sealed[sealed.length - 1]! ^= 1;
    await writeFile(path(), sealed);
    await expect(store.get(ref)).rejects.toThrow();
  });

  it('never leaves its folder', async () => {
    const store = new FileImageStore(root, box);
    await expect(store.get({ ...ref, imageId: '../../etc/passwd' })).rejects.toThrow();
    await expect(store.put(ref, Buffer.from('something else'))).rejects.toThrow();
  });
});

describe('checkAnswer', () => {
  const suggestion = {
    tooth: '16',
    code: 'crown',
    certainty: 'high',
    box: { left: 100, top: 50, right: 300, bottom: 250 },
    note: null,
  };

  it('turns pixels into shares of the image', () => {
    const { suggestions } = checkAnswer(
      { quality: 'good', suggestions: [suggestion], positions: [] },
      1000,
      500
    );
    const box = suggestions[0]!.box!;
    expect(box.x).toBeCloseTo(0.1);
    expect(box.y).toBeCloseTo(0.1);
    expect(box.width).toBeCloseTo(0.2);
    expect(box.height).toBeCloseTo(0.4);
  });

  it('drops teeth that do not exist and repeats, and keeps boxes inside the image', () => {
    const result = checkAnswer(
      {
        quality: 'limited',
        suggestions: [
          suggestion,
          suggestion,
          { ...suggestion, tooth: '19' },
          { ...suggestion, tooth: '21', box: { left: -5, top: 10, right: 2000, bottom: 20 } },
          { ...suggestion, tooth: '22', box: { left: 50, top: 50, right: 50, bottom: 60 } },
        ],
        positions: [],
      },
      1000,
      500
    );
    expect(result.suggestions.map((each) => each.tooth)).toEqual(['16', '21', '22']);
    expect(result.suggestions[1]!.box).toMatchObject({ x: 0, width: 1 });
    expect(result.suggestions[2]!.box).toBeNull();
    expect(result.dropped).toBe(2);
  });

  it('keeps only positions that say something about a tooth that is there', () => {
    const place = (tooth: string, tip: number, level = 'in_line') => ({
      tooth,
      tip,
      level,
      certainty: 'medium',
    });
    const { positions, dropped } = checkAnswer(
      {
        quality: 'good',
        suggestions: [{ ...suggestion, tooth: '25', code: 'missing' }],
        positions: [
          place('26', 20.4),
          place('26', 5),
          place('48', 200, 'buried'),
          place('11', 0),
          place('25', 10),
          place('19', 10),
        ],
      },
      1000,
      500
    );
    expect(positions.map(({ tooth, tip, level }) => [tooth, tip, level])).toEqual([
      ['26', 20, 'in_line'],
      ['48', 90, 'buried'],
    ]);
    expect(dropped).toBe(4);
  });

  it('keeps nothing from an unusable image and refuses other shapes', () => {
    expect(
      checkAnswer({ quality: 'unusable', suggestions: [suggestion], positions: [] }, 1000, 500)
        .suggestions
    ).toEqual([]);
    expect(() => checkAnswer({ teeth: [] }, 1000, 500)).toThrow(ReaderFailure);
    expect(() =>
      checkAnswer(
        { quality: 'good', suggestions: [{ ...suggestion, code: 'sound' }], positions: [] },
        10,
        10
      )
    ).toThrow(ReaderFailure);
  });
});

describe('readerFromConfig', () => {
  it('switches by setting', () => {
    const base = { XRAY_MODEL: 'claude-opus-5-5', ANTHROPIC_API_KEY: 'key' };
    expect(readerFromConfig({ ...base, XRAY_READER: 'claude' }).reader?.id).toBe('claude');
    expect(readerFromConfig({ ...base, XRAY_READER: 'manual' })).toEqual({
      reader: null,
      reason: 'manual',
    });
    expect(readerFromConfig({ XRAY_READER: 'claude', XRAY_MODEL: 'x' })).toEqual({
      reader: null,
      reason: 'not_configured',
    });
  });
});

describe('ClaudeXrayReader', () => {
  const copy = {
    jpeg: fakeJpeg(2000, 1000),
    width: 2000,
    height: 1000,
    examples: [],
    lessons: [],
  };
  const answering = (status: number, body: unknown, input: ReadingInput = copy) => {
    const requests: { headers: Headers; body: Record<string, unknown> }[] = [];
    const reader = new ClaudeXrayReader({
      apiKey: 'test-key',
      model: 'claude-opus-5-5',
      fetch: async (_url, init) => {
        requests.push({
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
        });
      },
    });
    return { requests, read: () => reader.read(input, new AbortController().signal) };
  };
  const message = (text: string, stop = 'end_turn') => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text },
    ],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 4300, output_tokens: 900 },
  });
  const answer = { quality: 'good', suggestions: [], positions: [] };

  it('sends the copy and nothing about the patient, and asks for the fixed shape', async () => {
    const { requests, read } = answering(200, message(JSON.stringify(answer)));
    expect(await read()).toMatchObject({
      model: 'claude-opus-5-5',
      answer,
      inputTokens: 4300,
      outputTokens: 900,
    });
    const { body, headers } = requests[0]!;
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(body).toMatchObject({
      model: 'claude-opus-5-5',
      system: INSTRUCTIONS,
      fallbacks: 'default',
      output_config: { effort: 'high', format: { type: 'json_schema' } },
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', data: copy.jpeg.toString('base64') },
              transformations: { oversized_image: 'error' },
            },
            { type: 'text', text: 'The image is 2000 pixels wide and 1000 pixels high.' },
          ],
        },
      ],
    });
    // Rejected by this model.
    for (const key of ['temperature', 'tool_choice', 'thinking'])
      expect(body).not.toHaveProperty(key);
  });

  it('puts checked X-rays in front as worked examples, and counts at the end', async () => {
    const example = { jpeg: fakeJpeg(1500, 700), width: 1500, height: 700 };
    const taught = {
      quality: 'good' as const,
      suggestions: [
        { tooth: '16', code: 'crown' as const, certainty: 'high' as const, box: null, note: null },
      ],
      positions: [],
    };
    const { requests, read } = answering(200, message(JSON.stringify(answer)), {
      ...copy,
      examples: [{ ...example, answer: taught }],
      lessons: [{ code: 'caries', approved: 2, corrected: 1, rejected: 4, added: 0 }],
    });
    await read();
    const { messages } = requests[0]!.body as {
      messages: { role: string; content: string | { type: string; text?: string }[] }[];
    };
    expect(messages.map((each) => each.role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.stringify(messages[0])).toContain(example.jpeg.toString('base64'));
    expect(JSON.parse(messages[1]!.content as string)).toEqual(taught);
    expect(JSON.stringify(messages[2])).toContain(copy.jpeg.toString('base64'));
    expect(JSON.stringify(messages[2])).toContain(
      'caries: 2 kept, 1 corrected, 4 rejected, 0 missed'
    );
  });

  it.each([
    [200, message('', 'refusal'), 'refused', false],
    [200, message('{"quality":', 'max_tokens'), 'unusable_output', false],
    [200, message('not json'), 'unusable_output', false],
    [
      401,
      { type: 'error', error: { type: 'authentication_error', message: 'x' } },
      'not_configured',
      false,
    ],
    [
      400,
      { type: 'error', error: { type: 'invalid_request_error', message: 'x' } },
      'provider_unavailable',
      false,
    ],
    [
      529,
      { type: 'error', error: { type: 'overloaded_error', message: 'x' } },
      'provider_unavailable',
      true,
    ],
  ])('explains a %i answer', async (status, body, reason, retry) => {
    await expect(answering(status, body).read()).rejects.toMatchObject({ reason, retry });
  });
});
