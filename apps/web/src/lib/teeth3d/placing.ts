import {
  ADJUSTMENT_LIMITS,
  type ChartEntry,
  type ToothAdjustment,
  type ToothPosition,
} from '@dental/contracts';
import { toothAppearance } from './appearance';
import { IMPACTED, SUNK } from './layout';

/** Where a tooth stands, as numbers. Without Three.js, so that a page can use it directly. */

/** Degrees that a tooth recorded as rotated is turned, until a dentist sets the turn. */
const ROTATED = 36;

export type Placing = Pick<ToothAdjustment, 'tip' | 'turn' | 'along' | 'out' | 'rise'>;

/** Where a tooth stands: where the dentist or an X-ray put it, or else what the findings say. */
export function placing(
  entries: ChartEntry[],
  tooth: string,
  position: ToothPosition | undefined
): Placing {
  const look = toothAppearance(entries, tooth);
  const stand = position ?? (look.level === 'impacted' ? IMPACTED : { tip: 0, level: look.level });
  const by = position?.adjusted;
  return {
    tip: stand.tip,
    turn: by?.turn ?? (look.turned ? ROTATED : 0),
    along: by?.along ?? 0,
    out: by?.out ?? 0,
    rise: (by?.rise ?? 0) - SUNK[stand.level],
  };
}

/** What the model shows now, as the numbers that the dentist can change. */
export function shownAdjustment(
  entries: ChartEntry[],
  tooth: string,
  position: ToothPosition | undefined
): ToothAdjustment {
  const { crownWidth = 100, crownHeight = 100, rootLength = 100 } = position?.adjusted ?? {};
  return { ...placing(entries, tooth, position), crownWidth, crownHeight, rootLength };
}

/** Inside the limits, in whole degrees and per cent and tenths of a millimetre. */
export function tidy(adjustment: ToothAdjustment): ToothAdjustment {
  const fit = (key: keyof ToothAdjustment, step: number) => {
    const [least, most] = ADJUSTMENT_LIMITS[key];
    // "+ 0" turns -0 into 0.
    return Math.min(most, Math.max(least, Math.round(adjustment[key] * step) / step)) + 0;
  };
  return {
    tip: fit('tip', 1),
    turn: fit('turn', 1),
    along: fit('along', 10),
    out: fit('out', 10),
    rise: fit('rise', 10),
    crownWidth: fit('crownWidth', 1),
    crownHeight: fit('crownHeight', 1),
    rootLength: fit('rootLength', 1),
  };
}

export const DRAG_MODES = ['move', 'lean', 'turn'] as const;
export type DragMode = (typeof DRAG_MODES)[number];
