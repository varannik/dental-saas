import { describe, expect, it } from 'vitest';
import { addTurn, otherPatient, type Turn } from './conversation';

describe('addTurn', () => {
  it('keeps the order, gives each turn its own id and forgets the oldest', () => {
    let turns: Turn[] = [];
    for (let i = 0; i < 120; i += 1) turns = addTurn(turns, { kind: 'said', text: `${i}` });
    expect(turns).toHaveLength(100);
    expect(turns[0]).toMatchObject({ text: '20' });
    expect(new Set(turns.map((turn) => turn.id)).size).toBe(100);
  });
});

describe('otherPatient', () => {
  it('is true only from one patient to a different one', () => {
    expect(otherPatient('a', 'b')).toBe(true);
    expect(otherPatient('a', 'a')).toBe(false);
    expect(otherPatient('a', null)).toBe(false);
    expect(otherPatient(null, 'b')).toBe(false);
  });
});
