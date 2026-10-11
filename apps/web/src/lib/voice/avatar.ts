/**
 * Lumina's expression from the voice state (ADR 0009). She mirrors the voice bar and never
 * says anything it does not: steady expressions follow what is happening, and a done or failed
 * command shows briefly. Sad and Angry are never used; they read as judgement in a clinic.
 */

export type AvatarMood = 'normal' | 'happy' | 'love' | 'error';

/** Something that just happened, for a brief reaction. */
export interface AvatarReaction {
  kind: 'done' | 'failed';
  /** When it happened, in milliseconds; a new value means a new reaction. */
  at: number;
}

export const REACTION_MS: Record<AvatarReaction['kind'], number> = { done: 2_000, failed: 2_500 };
/** An expression is held at least this long, so quick state changes do not make her flicker. */
export const MIN_DWELL_MS = 800;

/** The expression for what is going on now, before any reaction. */
export function steadyMood(state: { talking: boolean; pending: boolean }): AvatarMood {
  return state.talking || state.pending ? 'happy' : 'normal';
}

/** The expression to show at a moment: a recent reaction wins over the steady one. */
export function moodAt(
  steady: AvatarMood,
  reaction: AvatarReaction | null,
  now: number
): AvatarMood {
  if (reaction && now - reaction.at < REACTION_MS[reaction.kind]) {
    return reaction.kind === 'done' ? 'love' : 'error';
  }
  return steady;
}

/**
 * Whether to change from the shown expression now, or wait out the dwell; reactions always
 * show at once.
 */
export function shouldChange(
  shown: { mood: AvatarMood; since: number },
  next: AvatarMood,
  now: number,
  reaction: boolean
): boolean {
  if (next === shown.mood) return false;
  return reaction || now - shown.since >= MIN_DWELL_MS;
}
