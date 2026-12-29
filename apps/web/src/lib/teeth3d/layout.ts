import { isAnterior, PERMANENT_TEETH } from '@dental/contracts';

/**
 * Sizes and places for the 3D teeth, in millimetres. These are typical adult proportions, not
 * the patient's anatomy: the model is a map of the chart. x points to the viewer's right, y up
 * and z towards the viewer, so the patient's right is on the viewer's left as on the 2D chart.
 */

export interface ToothSize {
  /** Mesial to distal, and buccal to lingual, at the widest point. */
  width: number;
  depth: number;
  crown: number;
  root: number;
}

const size = (width: number, depth: number, crown: number, root: number): ToothSize => ({
  width,
  depth,
  crown,
  root,
});

/** From the central incisor to the third molar. */
const UPPER = [
  size(8.5, 7, 10.5, 13),
  size(6.5, 6, 9.2, 13),
  size(7.5, 8, 10, 17),
  size(7, 9, 8.5, 14),
  size(7, 9, 8.5, 14),
  size(10, 11, 7.8, 12.5),
  size(9.3, 11, 7.5, 11.5),
  size(8.5, 10, 7, 10.5),
];
const LOWER = [
  size(5.3, 6, 9, 12.5),
  size(5.8, 6.5, 9.3, 14),
  size(7, 7.5, 10.5, 16),
  size(7, 7.7, 8.5, 14),
  size(7, 8, 8.2, 14.5),
  size(11, 10.5, 7.8, 14),
  size(10.5, 10, 7.5, 13),
  size(10, 9.5, 7.2, 11),
];

export type ToothKind = 'incisor' | 'canine' | 'premolar' | 'molar';

export const TEETH: readonly string[] = [...PERMANENT_TEETH.upper, ...PERMANENT_TEETH.lower];

/** The 3D object of a tooth. Everything finds teeth by this name, never by position. */
export const toothObjectName = (tooth: string) => `Tooth_${tooth}`;

export const isUpper = (tooth: string) => tooth[0] === '1' || tooth[0] === '2';
const isPatientRight = (tooth: string) => tooth[0] === '1' || tooth[0] === '4';

export const toothSize = (tooth: string): ToothSize =>
  (isUpper(tooth) ? UPPER : LOWER)[Number(tooth[1]) - 1]!;

export function toothKind(tooth: string): ToothKind {
  if (isAnterior(tooth)) return tooth[1] === '3' ? 'canine' : 'incisor';
  return Number(tooth[1]) <= 5 ? 'premolar' : 'molar';
}

/** Space between the biting edges of the two arches. */
const OPENING = 9;
/** Half width and depth of the ellipse the teeth stand on. */
const ARCH = { upper: { a: 30, b: 47 }, lower: { a: 28, b: 45 } };

/** The point `distance` along the arch from the midline, and the direction it faces. */
export function archPoint(upper: boolean, distance: number) {
  const { a, b } = upper ? ARCH.upper : ARCH.lower;
  const side = Math.sign(distance);
  let left = Math.abs(distance);
  const step = Math.PI / 1000;
  let angle = 0;
  while (angle < Math.PI / 2 && left > 0) {
    left -= Math.hypot(a * Math.cos(angle), b * Math.sin(angle)) * step;
    angle += step;
  }
  // Behind the widest point the arch runs straight back.
  return {
    x: side * a * Math.sin(angle),
    z: b * Math.cos(angle) - Math.max(0, left) - b / 2,
    turn: side * Math.atan2(Math.sin(angle) / a, Math.cos(angle) / b),
  };
}

export interface ToothPlace {
  x: number;
  /** Height of the neck, where crown and root meet. */
  y: number;
  z: number;
  /** Rotation around y that makes the buccal side face outwards. */
  turn: number;
  /** Distance along the arch from the midline; negative on the patient's right. */
  distance: number;
  /** 1 when mesial is towards local +x, -1 when it is towards local -x. */
  mesial: 1 | -1;
  /** 1 when the crown points up, -1 when it points down. */
  occlusal: 1 | -1;
}

export function toothPlace(tooth: string): ToothPlace {
  const upper = isUpper(tooth);
  const sizes = upper ? UPPER : LOWER;
  const index = Number(tooth[1]) - 1;
  const before = sizes.slice(0, index).reduce((sum, each) => sum + each.width, 0);
  const distance = (before + sizes[index]!.width / 2) * (isPatientRight(tooth) ? -1 : 1);
  const height = OPENING / 2 + sizes[index]!.crown;
  return {
    ...archPoint(upper, distance),
    y: upper ? height : -height,
    distance,
    mesial: isPatientRight(tooth) ? 1 : -1,
    occlusal: upper ? -1 : 1,
  };
}
