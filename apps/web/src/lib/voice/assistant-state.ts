import type { OrbState } from '../assistant-orb';

/**
 * What the assistant's sphere shows (ADR 0014). It mirrors the panel and never says anything
 * the words there do not: steady states follow what is happening, and a done or failed command
 * shows briefly.
 */

/** Something that just happened, for a brief reaction. */
export interface AssistantReaction {
  kind: 'done' | 'failed';
  /** When it happened, in milliseconds; a new value means a new reaction. */
  at: number;
}

export const REACTION_MS: Record<AssistantReaction['kind'], number> = {
  done: 2_000,
  failed: 2_500,
};
/** A state is held at least this long, so quick changes do not make the sphere flicker. */
export const MIN_DWELL_MS = 500;

/** The state for what is going on now, before any reaction. */
export function steadyState(voice: { talking: boolean; thinking: boolean }): OrbState {
  if (voice.talking) return 'listening';
  return voice.thinking ? 'thinking' : 'ready';
}

/** The state at a moment: a recent reaction shows first, except over someone talking. */
export function stateAt(
  steady: OrbState,
  reaction: AssistantReaction | null,
  now: number
): OrbState {
  if (steady !== 'listening' && reaction && now - reaction.at < REACTION_MS[reaction.kind]) {
    return reaction.kind === 'done' ? 'done' : 'attention';
  }
  return steady;
}

/** Whether to change now or wait out the dwell; listening and reactions always show at once. */
export function shouldChange(
  shown: { state: OrbState; since: number },
  next: OrbState,
  now: number,
  urgent: boolean
): boolean {
  if (next === shown.state) return false;
  return urgent || now - shown.since >= MIN_DWELL_MS;
}
