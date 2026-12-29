import { byListOrder, isGap, surfacesOf, type ChartEntry, type Surface } from '@dental/contracts';

/**
 * Layout of the five-area tooth diagram, as clinicians draw it from the front: the patient's
 * right is on the viewer's left. Mesial faces the midline, so it is on the right for teeth in
 * quadrants 1 and 4 and on the left for quadrants 2 and 3. Buccal faces outwards: up for upper
 * teeth, down for lower teeth. The centre is occlusal, or incisal for front teeth.
 */

export type Area = 'top' | 'bottom' | 'left' | 'right' | 'center';

export function surfaceLayout(tooth: string): Record<Area, Surface> {
  const quadrant = Number(tooth[0]);
  const upper = quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;
  const patientRight = quadrant === 1 || quadrant === 4 || quadrant === 5 || quadrant === 8;
  const center = surfacesOf(tooth).includes('O') ? 'O' : 'I';
  return {
    top: upper ? 'B' : 'L',
    bottom: upper ? 'L' : 'B',
    left: patientRight ? 'D' : 'M',
    right: patientRight ? 'M' : 'D',
    center,
  };
}

export interface ToothView {
  /** What is recorded for the whole tooth, such as a crown and a root filling. */
  tooth: ChartEntry[];
  surfaces: Partial<Record<Surface, ChartEntry[]>>;
}

/** The chart entries of one tooth, for the whole tooth and per surface, in the list's order. */
export function toothView(entries: ChartEntry[], tooth: string): ToothView {
  const own = entries.filter((entry) => entry.tooth === tooth).sort(byListOrder);
  const view: ToothView = { tooth: own.filter((entry) => entry.surface === null), surfaces: {} };
  // Charts from before several findings per tooth can hold old surfaces of a tooth that is gone.
  if (view.tooth.some((entry) => isGap(entry.state))) return view;
  for (const entry of own) {
    if (entry.surface !== null) (view.surfaces[entry.surface] ??= []).push(entry);
  }
  return view;
}

/** What to call an entry: "other" is only known by its note. */
export const entryName = (entry: ChartEntry, codeName: (code: string) => string): string =>
  (entry.state === 'other' && entry.note) || codeName(entry.state);

/** A short spoken-style summary of a tooth, used as its accessible name. */
export function describeTooth(
  tooth: string,
  view: ToothView,
  codeName: (code: string) => string
): string {
  return [
    `Tooth ${tooth}`,
    ...view.tooth.map((entry) => entryName(entry, codeName)),
    ...Object.entries(view.surfaces).flatMap(([surface, found]) =>
      found.map((entry) => `${entryName(entry, codeName)} ${surface}`)
    ),
  ].join(', ');
}

/** The recorded states with the teeth that have them, most teeth first. */
export function statesOf(entries: ChartEntry[]): { state: string; teeth: string[] }[] {
  const states = new Map<string, Set<string>>();
  const missing = new Set(entries.filter((e) => e.state === 'missing').map((e) => e.tooth));
  for (const { tooth, state } of entries) {
    // Old surface findings of a tooth that is gone do not count.
    if (missing.has(tooth) && state !== 'missing') continue;
    states.set(state, (states.get(state) ?? new Set()).add(tooth));
  }
  return [...states]
    .map(([state, teeth]) => ({ state, teeth: [...teeth].sort() }))
    .sort((a, b) => b.teeth.length - a.teeth.length || a.state.localeCompare(b.state));
}
