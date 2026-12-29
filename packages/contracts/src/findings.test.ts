import { describe, expect, it } from 'vitest';
import { COMMANDS, findingProblem } from './commands.js';
import type { Surface } from './chart.js';
import {
  entriesAfter,
  FINDING_CODES,
  FINDINGS,
  findingsConflict,
  inRecordingOrder,
  isGap,
  stateOf,
  type FindingCode,
} from './findings.js';

const SESSION = '0192f3a1-7c1e-4d7a-9b0e-3d2a4c5e6f70';
type Seen = [code: FindingCode, surface?: Surface];

/** The chart of tooth 16 after recording these, one by one. */
function chart(...seen: Seen[]): string[] {
  let entries: { tooth: string; surface: Surface | null; state: string }[] = [];
  for (const [code, surface = null] of seen) {
    const state = stateOf(code);
    entries = entriesAfter(entries, { tooth: '16', surface, state });
    if (state) entries.push({ tooth: '16', surface, state });
  }
  return entries.map(({ surface, state }) => (surface ? `${surface}:${state}` : state));
}

describe('findings on one tooth', () => {
  it('keeps what is true together', () => {
    expect(chart(['crown'], ['root_canal_treated'], ['periapical_lesion'], ['calculus'])).toEqual([
      'crown',
      'root_canal_treated',
      'periapical_lesion',
      'calculus',
    ]);
    expect(chart(['implant'], ['crown'], ['bone_loss'])).toEqual(['implant', 'crown', 'bone_loss']);
    expect(chart(['restoration', 'O'], ['caries', 'O'])).toEqual(['O:restoration', 'O:caries']);
  });

  it('ends what a repair, an extraction or an implant makes untrue', () => {
    expect(chart(['caries', 'O'], ['caries', 'M'], ['restoration', 'O'])).toEqual([
      'M:caries',
      'O:restoration',
    ]);
    expect(chart(['caries', 'O'], ['crown'], ['periapical_lesion'], ['missing'])).toEqual([
      'missing',
    ]);
    expect(chart(['missing'], ['bone_lesion'], ['implant'])).toEqual(['bone_lesion', 'implant']);
    expect(chart(['crown'], ['root_canal_treated'], ['retained_root'])).toEqual([
      'root_canal_treated',
      'retained_root',
    ]);
    // Something only a tooth can have: it is there after all.
    expect(chart(['missing'], ['caries', 'O'])).toEqual(['O:caries']);
  });

  it('clears a surface, a tooth, or one finding', () => {
    expect(chart(['caries', 'O'], ['calculus'], ['sound', 'O'])).toEqual(['calculus']);
    expect(chart(['caries', 'O'], ['calculus'], ['sound'])).toEqual([]);
    const entries = [
      { tooth: '16', surface: null, state: 'crown' },
      { tooth: '16', surface: null, state: 'calculus' },
      { tooth: '17', surface: null, state: 'calculus' },
    ];
    const change = { tooth: '16', surface: null, state: null, endedState: 'calculus' };
    expect(entriesAfter(entries, change)).toEqual([entries[0], entries[2]]);
  });

  it('loses nothing seen at one moment, whatever the order on the screen', () => {
    for (const a of FINDING_CODES) {
      for (const b of FINDING_CODES) {
        if (a === b || a === 'sound' || b === 'sound') continue;
        const at = (code: FindingCode): Seen =>
          FINDINGS[code].scope === 'tooth' ? [code] : [code, 'O'];
        const line = (code: FindingCode) => {
          const [, surface] = at(code);
          return { code, surfaces: surface && [surface] };
        };
        if (findingsConflict(line(a), line(b))) continue;
        const order = inRecordingOrder([line(a), line(b)]).map(({ code }) => at(code));
        expect(chart(...order), `${a} with ${b}`).toHaveLength(2);
      }
    }
  });

  it('knows what cannot both be true', () => {
    const conflict = (a: FindingCode, b: FindingCode) =>
      findingsConflict({ code: a }, { code: b }) && findingsConflict({ code: b }, { code: a });
    expect(conflict('missing', 'crown')).toBe(true);
    expect(conflict('impacted', 'retained_root')).toBe(true);
    expect(conflict('crown', 'temporary_crown')).toBe(true);
    expect(conflict('missing', 'bone_lesion')).toBe(false);
    expect(conflict('crown', 'root_canal_treated')).toBe(false);
    expect(isGap('pontic')).toBe(true);
  });
});

describe('recording a finding', () => {
  it('needs a note for what the list does not name', () => {
    expect(findingProblem({ tooth: '16', code: 'other' })).toMatch(/note/);
    expect(findingProblem({ tooth: '16', code: 'other', note: 'Tooth jewel' })).toBeNull();
    const parse = (rest: object) =>
      COMMANDS['finding.add'].payload.safeParse({ sessionId: SESSION, tooth: '16', ...rest })
        .success;
    expect(parse({ code: 'other' })).toBe(false);
    expect(parse({ code: 'other', ended: true })).toBe(true);
    expect(parse({ code: 'sound', ended: true })).toBe(false);
  });
});
