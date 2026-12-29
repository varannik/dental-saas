import { COMMANDS, type ImageReading } from '@dental/contracts';
import { describe, expect, it } from 'vitest';
import {
  draftFrom,
  lineDecision,
  lineProblem,
  previewEntries,
  previewPositions,
  reviewBody,
  type FindingLine,
} from './review';

const id = (n: number) => `0192f3a1-7c1e-4d7a-9b0e-3d2a4c5e6f7${n}`;
const reading: ImageReading = {
  id: id(0),
  status: 'done',
  reader: 'claude',
  model: 'm',
  quality: 'good',
  error: null,
  requestedAt: '',
  finishedAt: '',
  suggestions: [
    { id: id(1), tooth: '16', code: 'crown', certainty: 'high', box: null, note: null },
    { id: id(2), tooth: '36', code: 'caries', certainty: 'low', box: null, note: null },
  ],
  positions: [{ id: id(3), tooth: '26', tip: 20, level: 'in_line', certainty: 'medium' }],
};
const own = (over: Partial<FindingLine>): FindingLine => ({
  key: 'own',
  suggestion: null,
  status: 'kept',
  tooth: '25',
  code: 'missing',
  surfaces: [],
  note: '',
  ...over,
});

describe('reviewing a draft', () => {
  it('starts with every line open, and with nothing while there is no finished draft', () => {
    const draft = draftFrom(reading);
    expect(draft.findings.map((line) => lineProblem(line, draft))).toEqual(['open', 'surfaces']);
    expect(draftFrom(null).findings).toEqual([]);
    expect(draftFrom({ ...reading, status: 'failed' }).positions).toEqual([]);
  });

  it('previews what stands on top of the chart, without what was rejected', () => {
    const draft = draftFrom(reading);
    draft.findings[0]!.status = 'rejected';
    draft.findings[1]!.surfaces = ['O'];
    const chart = [
      { tooth: '16', surface: null, state: 'watch', findingId: 'f', updatedAt: '' },
      { tooth: '36', surface: 'O' as const, state: 'restoration', findingId: 'f', updatedAt: '' },
    ];
    expect(previewEntries(chart, draft.findings).map((e) => [e.tooth, e.surface, e.state])).toEqual(
      [
        ['16', null, 'watch'],
        // Caries at a filling: both are there.
        ['36', 'O', 'restoration'],
        ['36', 'O', 'caries'],
      ]
    );
    expect(previewPositions(draft)).toEqual([{ tooth: '26', tip: 20, level: 'in_line' }]);
    draft.findings.push(own({ tooth: '26' }));
    expect(previewPositions(draft)).toEqual([]);
  });

  it('names what blocks a line', () => {
    const draft = draftFrom(reading);
    const check = (line: FindingLine) =>
      lineProblem(line, { ...draft, findings: [...draft.findings, line] });
    expect(check(own({}))).toBeNull();
    expect(check(own({ tooth: '16' }))).toBe('missing');
    expect(check(own({ tooth: '16', code: 'crown' }))).toBe('twice');
    expect(check(own({ tooth: '16', code: 'periapical_lesion' }))).toBeNull();
    expect(check(own({ tooth: '16', code: 'temporary_crown' }))).toBe('conflict');
    expect(check(own({ code: 'other' }))).toBe('note');
    expect(check(own({ code: 'other', note: 'Tooth jewel' }))).toBeNull();
    expect(check(own({ tooth: '11', code: 'caries', surfaces: ['O'] }))).toBe('surface');
    expect(lineProblem(draft.positions[0]!, { ...draft, findings: [own({ tooth: '26' })] })).toBe(
      'missing'
    );
  });

  it('tells approved from corrected, and builds a body the command accepts', () => {
    const draft = draftFrom(reading);
    const [crown, caries] = draft.findings;
    crown!.status = 'kept';
    expect(lineDecision(crown!)).toBe('approved');
    crown!.tooth = '17';
    expect(lineDecision(crown!)).toBe('corrected');
    caries!.status = 'rejected';
    draft.positions[0]!.status = 'kept';
    draft.positions[0]!.tip = 35;
    expect(lineDecision(draft.positions[0]!)).toBe('corrected');
    draft.findings.push(
      own({ note: ' gone ' }),
      own({ key: 'x', tooth: '18', status: 'rejected' })
    );
    const body = reviewBody(reading.id, draft);
    expect(body).toEqual({
      readingId: id(0),
      findings: [
        { suggestionId: id(1), tooth: '17', code: 'crown' },
        { suggestionId: id(2), rejected: true, tooth: '36', code: 'caries' },
        { tooth: '25', code: 'missing', note: 'gone' },
      ],
      positions: [{ suggestionId: id(3), tooth: '26', tip: 35, level: 'in_line' }],
      wholeMouthChecked: true,
    });
    expect(COMMANDS['image.review'].payload.safeParse({ ...body, imageId: id(4) }).success).toBe(
      true
    );
  });
});
