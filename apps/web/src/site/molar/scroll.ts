import type { Copy } from './explorer';
import { makeClip, sample } from './motion';
import { homeView, type View } from './renderer';

// One unit is a distance on the page. A chapter includes the condition,
// its possible treatment and the alternative course without treatment.
export const opening = 1.5;
export const chapter = 3;
export const finalHold = 0.55;
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
function easeBetween(value: number, a: number, b: number) {
  const t = clamp01((value - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// The trajectory depends only on scroll position, even when reversing
// through a restoration or jumping directly to the last chapter.
export function scrollFrame(position: number, reduced: boolean, copy: Copy) {
  const arrive = reduced ? Number(position >= 0.4) : easeBetween(position, 0, 0.59);
  const reveal = reduced ? Number(position >= 1.15) : easeBetween(position, 0.72, opening);
  const scan = easeBetween(reveal, 0, 0.47);
  const show = easeBetween(reveal, 0.52, 1);
  const progress = clamp01((position - opening) / (chapter * copy.stages.length));
  const cursor = progress * copy.stages.length;
  const index = Math.min(Math.floor(cursor), copy.stages.length - 1);
  const local = (cursor - index) * chapter;
  const state = local < 0.6 ? 'current' : local < 1.94 ? 'treated' : 'untreated';
  const treated = state === 'treated';
  const untreated = state === 'untreated';
  const start = { stage: index, severity: index, care: 0 };
  const restored = { ...start, care: Number(index > 0) };
  // Hold the finished repair, then wipe back to the *original* condition.
  // The lesion does not grow out of a filling, crown or implant.
  const wipe = reduced || !index ? 1 : easeBetween(local, 1.94, 2.22);
  const clip = makeClip({ index, state, animate: false });
  const playback = reduced
    ? 1
    : treated
      ? clamp01((local - 0.62) / 1.04)
      : clamp01((local - 2.22) / 0.72);
  const motion = state === 'current' ? null : sample(clip, playback, copy);
  const pose = motion?.transition.pose ?? start;
  const returning = untreated && wipe < 1;
  const caption = returning ? copy.returning : (motion?.caption ?? copy.timing);

  // Frame the enamel closely, then move down to expose the root tips.
  // Back away during treatment to keep instruments and crowns in view.
  const open = easeBetween(reveal, 0.16, 0.95);
  const entrance = 4 * open * (1 - open);
  const pullBack = treated ? easeBetween(playback, 0, 0.36) : untreated ? 1 - wipe : 0;
  const crown = reduced
    ? 0
    : easeBetween(pose.severity, 0, 1) *
      (1 - easeBetween(pose.severity, 3.25, 5.6)) *
      (1 - pullBack);
  const camera = treated && !reduced ? motion : null;
  const view: View = {
    stage: pose.stage,
    treated,
    section: true,
    support: reveal > 0.42,
    transition: {
      pose,
      from: returning ? restored : start,
      wipe: returning ? wipe : 1,
    },
    reveal,
    roll: 0.43 * (1 - open),
    yaw: homeView.yaw * open - 0.15 * (1 - open) - 0.24 * crown + (camera?.yaw ?? 0),
    pitch: homeView.pitch + 0.24 * (1 - open) + 0.13 * crown + (camera?.pitch ?? 0),
    zoom: 1,
    lens: (camera?.zoom ?? 1) + 0.13 * (1 - open) + 0.23 * entrance + 0.49 * crown,
    center: 0.5 * (1 - open) + 2.45 * entrance + 4.15 * crown + (camera?.center ?? 0),
  };
  const poster = treated && index ? index + '-care' : String(index + Number(untreated));
  return {
    index,
    state,
    caption,
    arrive,
    scan,
    show,
    progress,
    view,
    file: '/molar/' + poster + '.webp',
    phase: position < 0.59 ? 'intro' : position < 0.72 ? 'center' : show < 0.5 ? 'reveal' : state,
  } as const;
}
