import { describe, expect, it } from 'vitest';
import { MIN_DWELL_MS, REACTION_MS, shouldChange, stateAt, steadyState } from './assistant-state';

describe('what the assistant shows', () => {
  it('listens while someone talks, thinks while an answer is awaited, otherwise is ready', () => {
    expect(steadyState({ talking: false, thinking: false })).toBe('ready');
    expect(steadyState({ talking: false, thinking: true })).toBe('thinking');
    expect(steadyState({ talking: true, thinking: true })).toBe('listening');
  });

  it('reacts briefly to a done or failed command, then returns to the steady state', () => {
    expect(stateAt('ready', { kind: 'done', at: 1_000 }, 1_500)).toBe('done');
    expect(stateAt('ready', { kind: 'done', at: 1_000 }, 1_000 + REACTION_MS.done)).toBe('ready');
    expect(stateAt('thinking', { kind: 'failed', at: 1_000 }, 2_000)).toBe('attention');
    expect(stateAt('ready', { kind: 'failed', at: 1_000 }, 1_000 + REACTION_MS.failed)).toBe(
      'ready'
    );
    expect(stateAt('thinking', null, 5_000)).toBe('thinking');
  });

  it('never hides that it is listening behind an old reaction', () => {
    expect(stateAt('listening', { kind: 'failed', at: 1_000 }, 1_100)).toBe('listening');
  });

  it('holds a state long enough not to flicker, but shows urgent ones at once', () => {
    const shown = { state: 'ready' as const, since: 1_000 };
    expect(shouldChange(shown, 'thinking', 1_000 + MIN_DWELL_MS - 1, false)).toBe(false);
    expect(shouldChange(shown, 'thinking', 1_000 + MIN_DWELL_MS, false)).toBe(true);
    expect(shouldChange(shown, 'attention', 1_001, true)).toBe(true);
    expect(shouldChange(shown, 'ready', 9_999, false)).toBe(false);
  });
});
