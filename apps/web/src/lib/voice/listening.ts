/**
 * Listening after a click (ADR 0014): nobody is holding a button, so listening must end by
 * itself. It ends after a pause, when nothing is said, and in any case after a minute.
 */

export type ListenEnd = 'pause' | 'nothing' | 'limit';

const PAUSE_MS = 1_500;
const NOTHING_MS = 8_000;
const LIMIT_MS = 60_000;

export class ListenTimer {
  private total = 0;
  private silent = 0;
  /** Whether anything was said since listening began. */
  heard = false;

  /** Call for every frame of sound; answers why to stop, or null to go on. */
  push(speaking: boolean, frameMs: number): ListenEnd | null {
    this.total += frameMs;
    this.silent = speaking ? 0 : this.silent + frameMs;
    if (speaking) this.heard = true;
    if (this.heard && this.silent >= PAUSE_MS) return 'pause';
    if (!this.heard && this.total >= NOTHING_MS) return 'nothing';
    return this.total >= LIMIT_MS ? 'limit' : null;
  }

  reset() {
    this.total = 0;
    this.silent = 0;
    this.heard = false;
  }
}

/**
 * How loud the voice looks, 0 to 1, from the meter's level (-60 to 0 dBFS). A quiet room is 0 and
 * close, clear speech is near 1, so the sphere rests between words and moves with them.
 */
export function loudness(level: number): number {
  return Math.min(1, Math.max(0, (level - 0.3) / 0.45));
}
