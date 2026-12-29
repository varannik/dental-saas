import type { Surface } from '@dental/contracts';
import {
  BufferAttribute,
  CatmullRomCurve3,
  Color,
  LatheGeometry,
  Quaternion,
  TubeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three';
import { COLORS, type ToothAppearance } from './appearance';
import type { Zone } from '../finding-looks';
import type { ToothShape } from './model';

/** Colours and extra shapes for one tooth of the anatomy model. */

const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Where a point is on its tooth: along the crown (0 neck, 1 bite) and across it (-1 to 1). */
export function onTooth(shape: ToothShape, point: Vector3) {
  return {
    height: point.dot(shape.occlusal) / shape.crown,
    mesial: point.dot(shape.mesial) / (shape.width / 2),
    buccal: point.dot(shape.buccal) / (shape.depth / 2),
  };
}

/** How much a point belongs to a tooth surface, fading out softly at its edges. */
export function surfaceWeight(shape: ToothShape, point: Vector3, surface: Surface): number {
  const { height, mesial, buccal } = onTooth(shape, point);
  if (surface === 'O' || surface === 'I') return smoothstep(0.62, 0.85, height);
  const across = Math.hypot(mesial, buccal);
  if (across === 0) return 0;
  const towards = { M: mesial, D: -mesial, B: buccal, L: -buccal }[surface] / across;
  return (
    smoothstep(0.6, 0.92, towards) *
    smoothstep(0.25, 0.6, across) *
    smoothstep(0.02, 0.25, height) *
    (1 - smoothstep(0.72, 0.9, height))
  );
}

/** How much a point belongs to a part of the tooth, or to one side of that part. */
export function zoneWeight(
  shape: ToothShape,
  point: Vector3,
  zone: Zone,
  surface: Surface | null
): number {
  const { height, mesial, buccal } = onTooth(shape, point);
  const down = -point.dot(shape.occlusal) / shape.root;
  if (surface && (zone === 'crown' || zone === 'bite' || surface === 'O' || surface === 'I')) {
    return surfaceWeight(shape, point, surface);
  }
  const part =
    zone === 'crown'
      ? smoothstep(-0.1, 0.06, height)
      : zone === 'bite'
        ? smoothstep(0.62, 0.85, height)
        : zone === 'neck'
          ? smoothstep(-0.12, 0, height) * (1 - smoothstep(0.22, 0.4, height))
          : zone === 'collar'
            ? smoothstep(-0.02, 0.05, down) * (1 - smoothstep(0.35, 0.55, down))
            : zone === 'root'
              ? smoothstep(0, 0.08, down)
              : zone === 'apex'
                ? smoothstep(0.6, 0.75, down)
                : 0;
  if (!surface) return part;
  const across = Math.hypot(mesial, buccal) || 1;
  const towards = { M: mesial, D: -mesial, B: buccal, L: -buccal }[
    surface as 'M' | 'D' | 'B' | 'L'
  ];
  return part * smoothstep(0.45, 0.85, towards / across);
}

/** Paints enamel, root, shadow and findings into the points of a copy of the tooth. */
export function paintedTooth(shape: ToothShape, look: ToothAppearance): BufferGeometry {
  const geometry = shape.geometry.clone();
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const [point, color, tint] = [new Vector3(), new Color(), new Color()];
  const [enamel, root] = [new Color(COLORS.enamel), new Color(COLORS.root)];
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const { height } = onTooth(shape, point);
    const crown = smoothstep(-0.1, 0.06, height);
    color.lerpColors(root, enamel, crown);
    if (look.buried) color.lerp(tint.set(look.buried), 0.45);
    if (look.crown) color.lerp(tint.set(look.crown), crown * 0.8);
    for (const { color: value, zone, surface } of look.paint) {
      const strength = surface ? 0.9 : 0.75;
      color.lerp(tint.set(value), zoneWeight(shape, point, zone, surface) * strength);
    }
    // Shadow is a little cool, so that gaps between teeth do not look dirty.
    const shade = 0.35 + 0.65 * shape.shade[i]!;
    colors.set([color.r * shade, color.g * shade, color.b * (shade * 0.96 + 0.04)], i * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

/** Only the crown, or only the root, of a tooth. */
export function half(shape: ToothShape, geometry: BufferGeometry, part: 'crown' | 'root') {
  const result = geometry.clone();
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const point = new Vector3();
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const height = corners.reduce(
      (sum, corner) => sum + point.fromBufferAttribute(position, corner).dot(shape.occlusal),
      0
    );
    if (height >= 0 === (part === 'crown')) kept.push(...corners);
  }
  result.setIndex(kept);
  return result;
}

export function rootFillingGeometries(shape: ToothShape): BufferGeometry[] {
  return shape.canals
    .filter((line) => line.length > 1)
    .map((line) => new TubeGeometry(new CatmullRomCurve3(line), 32, 0.55, 10));
}

/** A post from the crown into the upper half of the widest root. */
export function postGeometry(shape: ToothShape): BufferGeometry | null {
  const canal = [...shape.canals].sort((a, b) => b.length - a.length)[0];
  if (!canal || canal.length < 2) return null;
  const top = shape.occlusal.clone().multiplyScalar(shape.crown * 0.35);
  const line = new CatmullRomCurve3([...canal.slice(Math.floor(canal.length / 2)), top]);
  return new TubeGeometry(line, 16, 0.85, 12);
}

/** Where soft balls sit: at every root tip, on the gum, or deep in the bone. */
export function markPlaces(
  shape: ToothShape,
  zone: 'tip' | 'gum' | 'bone'
): { at: Vector3; radius: number }[] {
  const along = (distance: number) => shape.occlusal.clone().multiplyScalar(distance);
  if (zone === 'tip') {
    const tips = shape.canals.flatMap((canal) => (canal[0] ? [canal[0]] : []));
    return tips.map((at) => ({ at: at.clone(), radius: 1.9 }));
  }
  if (zone === 'gum') {
    const at = along(-shape.root * 0.35).addScaledVector(shape.buccal, shape.depth / 2 + 0.8);
    return [{ at, radius: 1.6 }];
  }
  return [{ at: along(-shape.root - 3), radius: 3.8 }];
}

/** A threaded implant from the neck into the bone. */
export function implantGeometry(shape: ToothShape): BufferGeometry {
  const radius = Math.min(2.3, shape.width * 0.27);
  const length = Math.min(12, shape.root);
  const profile = [new Vector2(radius * 1.25, 0), new Vector2(radius, 1.4)];
  for (let y = 1.8; y < length - 1; y += 1) {
    const taper = 1 - 0.3 * (y / length);
    profile.push(new Vector2(radius * 0.8 * taper, y), new Vector2(radius * 1.12 * taper, y + 0.5));
  }
  profile.push(new Vector2(radius * 0.5, length), new Vector2(0, length));
  return new LatheGeometry(profile, 32).applyQuaternion(
    new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), shape.occlusal.clone().negate())
  );
}
