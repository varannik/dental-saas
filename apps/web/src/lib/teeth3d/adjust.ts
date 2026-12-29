import type { ToothPosition } from '@dental/contracts';
import { Vector3 } from 'three';
import type { ToothShape } from './model';
import type { DragMode, Placing } from './placing';

/** The hand of the dentist on the 3D model: shaping and dragging one tooth (ADR 0015). */

/** The axis for a positive turn: the outer side goes towards the midline. */
export const turnAxis = ({ buccal, mesial }: ToothShape) =>
  buccal.clone().cross(mesial).normalize();

/**
 * A copy of the tooth with another crown or root, or the tooth itself when nothing changed. The
 * neck stays in its place; a wider crown narrows into the root below it.
 */
export function adjustedShape(shape: ToothShape, position: ToothPosition | undefined): ToothShape {
  const { crownWidth = 100, crownHeight = 100, rootLength = 100 } = position?.adjusted ?? {};
  if (crownWidth === 100 && crownHeight === 100 && rootLength === 100) return shape;
  const [wide, high, long] = [crownWidth / 100, crownHeight / 100, rootLength / 100];
  const { occlusal, mesial } = shape;
  const move = (point: Vector3) => {
    const height = point.dot(occlusal);
    // Full width in the crown, back to the typical root over its first third.
    const down = Math.min(1, Math.max(0, -height / (shape.root / 3)));
    const across = (wide - 1) * (1 - down * down * (3 - 2 * down));
    const side = point.dot(mesial);
    return point
      .addScaledVector(occlusal, height * ((height > 0 ? high : long) - 1))
      .addScaledVector(mesial, side * across);
  };
  const geometry = shape.geometry.clone();
  const points = geometry.getAttribute('position');
  const point = new Vector3();
  for (let i = 0; i < points.count; i++) {
    move(point.fromBufferAttribute(points, i));
    points.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return {
    ...shape,
    geometry,
    crown: shape.crown * high,
    root: shape.root * long,
    width: shape.width * wide,
    canals: shape.canals.map((line) => line.map((each) => move(each.clone()))),
  };
}

/** Millimetres from the middle of a tooth to where a hand would hold it to lean it. */
const LEVER = 10;
const DEGREES_PER_PIXEL = 0.6;

/** What a drag over the screen does to a tooth. The tooth follows the pointer. */
export function dragged(
  mode: DragMode,
  shape: ToothShape,
  /** Pixels to the right and up. */
  { x, y }: { x: number; y: number },
  /** Directions of the screen in the model; `eye` points to the viewer. */
  screen: { right: Vector3; up: Vector3; eye: Vector3; millimetresPerPixel: number }
): Partial<Placing> {
  const moved = screen.right
    .clone()
    .multiplyScalar(x)
    .addScaledVector(screen.up, y)
    .multiplyScalar(screen.millimetresPerPixel);
  if (mode === 'move') {
    return {
      along: moved.dot(shape.mesial),
      out: moved.dot(shape.buccal),
      rise: moved.dot(shape.occlusal),
    };
  }
  if (mode === 'lean') return { tip: ((moved.dot(shape.mesial) / LEVER) * 180) / Math.PI };
  const axis = turnAxis(shape);
  // How the side that faces the viewer goes over the screen; seen along the axis, the far edge.
  const sideways = axis.clone().cross(screen.eye).dot(screen.right);
  const way = Math.abs(sideways) > 0.25 ? sideways : -axis.dot(screen.eye);
  return { turn: x * DEGREES_PER_PIXEL * Math.sign(way) };
}
