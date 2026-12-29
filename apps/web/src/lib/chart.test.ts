import type { ChartEntry } from '@dental/contracts';
import { describe, expect, it } from 'vitest';
import { describeTooth, surfaceLayout, toothView, statesOf } from './chart';

describe('surfaceLayout', () => {
  it('puts mesial towards the midline and buccal outwards', () => {
    // Upper right first molar, drawn on the viewer's left: midline to the right.
    expect(surfaceLayout('16')).toEqual({
      top: 'B',
      bottom: 'L',
      left: 'D',
      right: 'M',
      center: 'O',
    });
    // Upper left central incisor: midline to the left, incisal edge in the centre.
    expect(surfaceLayout('21')).toEqual({
      top: 'B',
      bottom: 'L',
      left: 'M',
      right: 'D',
      center: 'I',
    });
    // Lower left first molar: buccal faces down.
    expect(surfaceLayout('36')).toMatchObject({ top: 'L', bottom: 'B', left: 'M', right: 'D' });
    // Lower right canine.
    expect(surfaceLayout('43')).toMatchObject({ left: 'D', right: 'M', center: 'I' });
  });
});

describe('toothView', () => {
  const entry = (tooth: string, surface: ChartEntry['surface'], state: string): ChartEntry => ({
    tooth,
    surface,
    state,
    findingId: 'f',
    updatedAt: '2026-10-06T00:00:00.000Z',
  });

  it('splits whole-tooth and surface states for one tooth', () => {
    const entries = [
      entry('16', null, 'crown'),
      entry('16', 'M', 'caries'),
      entry('16', 'O', 'restoration'),
      entry('26', null, 'missing'),
    ];
    expect(toothView(entries, '16')).toEqual({
      tooth: [entries[0]],
      surfaces: { M: [entries[1]], O: [entries[2]] },
    });
    expect(toothView(entries, '11')).toEqual({ tooth: [], surfaces: {} });
    expect(describeTooth('16', toothView(entries, '16'), (code) => code)).toBe(
      'Tooth 16, crown, caries M, restoration O'
    );
  });
});

describe('describeTooth', () => {
  it('names everything on a tooth, and what the list does not name by its note', () => {
    const entry = (state: string, note: string | null = null) => ({
      tooth: '16',
      state,
      note,
      surface: null,
      findingId: '',
      updatedAt: '',
    });
    const entries = [entry('other', 'Tooth jewel'), entry('crown'), entry('periapical_lesion')];
    expect(describeTooth('16', toothView(entries, '16'), (code) => code)).toBe(
      'Tooth 16, periapical_lesion, crown, Tooth jewel'
    );
  });
});

describe('statesOf', () => {
  it('counts teeth, not surfaces, and nothing on a missing tooth', () => {
    const entry = (tooth: string, state: string, surface: 'M' | 'O' | null = null) => ({
      tooth,
      state,
      surface,
      findingId: '',
      updatedAt: '',
    });
    expect(
      statesOf([
        entry('16', 'missing'),
        entry('16', 'caries', 'O'),
        entry('26', 'caries', 'O'),
        entry('26', 'caries', 'M'),
        entry('25', 'caries', 'M'),
      ])
    ).toEqual([
      { state: 'caries', teeth: ['25', '26'] },
      { state: 'missing', teeth: ['16'] },
    ]);
  });
});
