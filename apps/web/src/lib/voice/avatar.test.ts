import { describe, expect, it } from 'vitest';
import { MIN_DWELL_MS, moodAt, REACTION_MS, shouldChange, steadyMood } from './avatar';

describe('Lumina expressions', () => {
  it('looks happy while listening or when a proposal waits, otherwise calm', () => {
    expect(steadyMood({ talking: false, pending: false })).toBe('normal');
    expect(steadyMood({ talking: true, pending: false })).toBe('happy');
    expect(steadyMood({ talking: false, pending: true })).toBe('happy');
  });

  it('reacts briefly to a done or failed command, then returns to the steady expression', () => {
    expect(moodAt('normal', { kind: 'done', at: 1_000 }, 1_500)).toBe('love');
    expect(moodAt('normal', { kind: 'done', at: 1_000 }, 1_000 + REACTION_MS.done)).toBe('normal');
    expect(moodAt('happy', { kind: 'failed', at: 1_000 }, 2_000)).toBe('error');
    expect(moodAt('happy', { kind: 'failed', at: 1_000 }, 1_000 + REACTION_MS.failed)).toBe(
      'happy'
    );
    expect(moodAt('happy', null, 5_000)).toBe('happy');
  });

  it('holds an expression long enough not to flicker, but shows reactions at once', () => {
    const shown = { mood: 'normal' as const, since: 1_000 };
    expect(shouldChange(shown, 'happy', 1_000 + MIN_DWELL_MS - 1, false)).toBe(false);
    expect(shouldChange(shown, 'happy', 1_000 + MIN_DWELL_MS, false)).toBe(true);
    expect(shouldChange(shown, 'error', 1_001, true)).toBe(true);
    expect(shouldChange(shown, 'normal', 9_999, false)).toBe(false);
  });

  it('never uses Sad or Angry', () => {
    const moods = new Set<string>();
    for (const talking of [true, false]) {
      for (const pending of [true, false]) {
        const steady = steadyMood({ talking, pending });
        for (const reaction of [
          null,
          { kind: 'done' as const, at: 0 },
          { kind: 'failed' as const, at: 0 },
        ]) {
          moods.add(moodAt(steady, reaction, 10));
        }
      }
    }
    expect([...moods].sort()).toEqual(['error', 'happy', 'love', 'normal']);
  });
});
