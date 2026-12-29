import { describe, expect, it } from 'vitest';
import { ListenTimer, loudness } from './listening';

/** Pushes frames for a while; answers when and why it stopped. */
function run(timer: ListenTimer, speaking: boolean, ms: number) {
  for (let at = 20; at <= ms; at += 20) {
    const end = timer.push(speaking, 20);
    if (end) return { end, at };
  }
  return null;
}

describe('ListenTimer', () => {
  it('stops after a pause, not between words', () => {
    const timer = new ListenTimer();
    expect(run(timer, true, 1_000)).toBeNull();
    expect(run(timer, false, 1_000)).toBeNull();
    expect(run(timer, true, 500)).toBeNull();
    expect(run(timer, false, 5_000)).toEqual({ end: 'pause', at: 1_500 });
    expect(timer.heard).toBe(true);
  });

  it('stops when nothing is said', () => {
    const timer = new ListenTimer();
    expect(run(timer, false, 20_000)).toEqual({ end: 'nothing', at: 8_000 });
    expect(timer.heard).toBe(false);
  });

  it('never listens for more than a minute', () => {
    expect(run(new ListenTimer(), true, 120_000)).toEqual({ end: 'limit', at: 60_000 });
  });

  it('starts again after a reset', () => {
    const timer = new ListenTimer();
    run(timer, true, 1_000);
    timer.reset();
    expect(timer.heard).toBe(false);
    expect(run(timer, false, 20_000)).toEqual({ end: 'nothing', at: 8_000 });
  });
});

describe('loudness', () => {
  it('is still in a quiet room and full for clear speech', () => {
    expect(loudness(0)).toBe(0);
    expect(loudness(0.25)).toBe(0);
    expect(loudness(0.5)).toBeCloseTo(0.44, 1);
    expect(loudness(0.8)).toBe(1);
  });
});
