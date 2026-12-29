import type { VoiceInterpretation } from '@dental/contracts';

/**
 * The conversation in the assistant's panel. It lives in this tab only and is never stored: the
 * record keeps the commands, not the talk.
 */

export type Turn =
  | { id: number; kind: 'said'; text: string }
  | { id: number; kind: 'understood'; interpretation: VoiceInterpretation }
  | { id: number; kind: 'result'; ok: boolean; message: string };

/** Turn without its id, which is given when it is added. */
export type NewTurn = Turn extends infer T ? (T extends Turn ? Omit<T, 'id'> : never) : never;

const KEPT = 100;

export function addTurn(turns: Turn[], turn: NewTurn): Turn[] {
  const id = (turns.at(-1)?.id ?? 0) + 1;
  return [...turns, { ...turn, id } as Turn].slice(-KEPT);
}

/** Whether the screen went from one patient to another; leaving to a list is not a change. */
export function otherPatient(last: string | null, next: string | null | undefined): boolean {
  return !!last && !!next && last !== next;
}
