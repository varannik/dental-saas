import type { Pose, Transition } from './renderer';
import type { Copy } from './explorer';

export const states = ['current', 'treated', 'untreated'] as const;
export type Scenario = (typeof states)[number];
export type Selection = { index: number; state: Scenario; animate: boolean };

type Clip = {
  selection: Selection;
  from: Pose;
  start: number;
  end: number;
  treatment: boolean;
  reset: number;
  duration: number;
};

const ease = (t: number) => t * t * (3 - 2 * t);
const within = (t: number, a: number, b: number) =>
  ease(Math.max(0, Math.min(1, (t - a) / (b - a))));

// Each choice describes an alternative outcome of the original condition.
// When switching branches, wipe back to the same untreated starting tooth
// before proceeding. Never show a filling turning into a deeper lesion.
export function makeClip(selection: Selection, previous?: Pose): Clip {
  const { index, state } = selection;
  const end = index + Number(state === 'untreated');
  const treatment = state === 'treated' && index > 0;
  const returning =
    state === 'current' && previous && (previous.care > 0 || previous.severity > index);
  const start = state === 'current' && !returning ? Math.max(0, index - 1) : index;
  const from = previous ?? { stage: start, severity: start, care: 0 };
  const reset = from.care > 0 || from.severity !== start ? 840 : 0;
  const run = returning
    ? 0
    : treatment
      ? [0, 3200, 3900, 4200, 4900, 5700, 5900, 6800][index]
      : 3200;
  return {
    selection,
    from,
    start,
    end,
    treatment,
    reset,
    duration: reset + run,
  };
}

// Phase boundaries correspond to the volumes being prepared, filled and
// seated in model.ts. Timing here is for playback only.
const careCues = [
  [],
  [0, 0.25, 0.82],
  [0, 0.36, 0.79],
  [0, 0.36, 0.78],
  [0, 0.36, 0.61, 0.92],
  [0, 0.17, 0.375, 0.54, 0.72, 0.96],
  [0, 0.17, 0.375, 0.54, 0.72, 0.96],
  [0, 0.23, 0.34, 0.64, 0.79, 0.97],
];

export function sample(clip: Clip, progress: number, copy: Copy) {
  const { selection, start, end, from, reset, duration, treatment } = clip;
  const elapsed = progress * duration;
  const t = duration === reset ? 1 : Math.max(0, (elapsed - reset) / (duration - reset));
  const wipe = reset ? within(elapsed, 0, reset) : 1;
  const severity = start + (end - start) * within(t, 0.055, 0.925);
  const pose = { stage: end, severity, care: treatment ? t : 0 };
  const transition: Transition = { pose, from, wipe };
  const { index } = selection;
  const stage = copy.stages[index];
  let caption = stage.title;
  if (wipe < 1) caption = copy.returning;
  else if (treatment) {
    const phase = careCues[index].filter((cue) => t >= cue).length - 1;
    caption = stage.phases[phase];
  } else if (start !== end) {
    caption = copy.stages[start].changes[t < 0.45 ? 0 : 1];
  } else if (index === 0 && selection.state === 'treated') caption = copy.healthyPlan;

  // Ease in near the chewing surface, pull back to leave room for the
  // separate onlay/crown, and end at the patient's own camera position.
  const drift = within(t, 0, 0.32) * (1 - within(t, 0.68, 1));
  const crown = treatment && end >= 4 ? within(t, 0.36, 0.6) * (1 - within(t, 0.8, 1)) : 0;
  const lift = treatment && end === 7 ? within(t, 0, 0.14) * (1 - within(t, 0.27, 0.46)) : 0;
  const close = end < 5 ? drift * (1 - crown) : 0;
  const orbit = !end ? 0.68 : 0.19;
  return {
    transition,
    caption,
    yaw: -orbit * drift,
    pitch: 0.19 * close + 0.055 * drift,
    zoom: 1 + 0.18 * close - 0.175 * crown - 0.21 * lift,
    center: 1.94 * close + 2.64 * crown + 2.76 * lift,
  };
}
