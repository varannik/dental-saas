import type { Surface } from '@dental/contracts';
import { BufferAttribute, BufferGeometry, LatheGeometry, Vector2 } from 'three';
import {
  archPoint,
  isUpper,
  TEETH,
  toothKind,
  toothPlace,
  toothSize,
  type ToothKind,
} from './layout';

/**
 * Tooth shapes built from stacked rings. A tooth is described with +x mesial, +y towards the
 * biting edge and +z buccal, with its neck at the origin, then mirrored into its quadrant.
 */

type Point = [x: number, y: number, z: number];
const SEGMENTS = 40;

/** A rounded rectangle: exponent 2 is an ellipse, higher is squarer. */
function ring(rx: number, rz: number, exponent = 2): [number, number][] {
  return Array.from({ length: SEGMENTS }, (_, i) => {
    // Half a step off the axes, so that no face straddles two tooth surfaces.
    const angle = ((i + 0.5) / SEGMENTS) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const power = 2 / exponent;
    return [rx * Math.sign(c) * Math.abs(c) ** power, rz * Math.sign(s) * Math.abs(s) ** power];
  });
}

/** Joins rings, first to last, and closes the last one. `mirror` lists the axes' signs. */
function loft(rings: Point[][], mirror: [number, number]): BufferGeometry {
  const last = rings.at(-1)!;
  const centre = last
    .reduce<Point>((sum, p) => [sum[0] + p[0], sum[1] + p[1], sum[2] + p[2]], [0, 0, 0])
    .map((v) => v / last.length) as Point;
  const points = [...rings.flat(), centre].flatMap(([x, y, z]) => [
    x * mirror[0],
    y * mirror[1],
    z,
  ]);
  const rising = rings.at(-1)![0]![1] > rings[0]![0]![1];
  const flip = mirror[0] * mirror[1] * (rising ? 1 : -1) < 0;
  const index: number[] = [];
  const face = (a: number, b: number, c: number) => index.push(...(flip ? [a, b, c] : [a, c, b]));
  for (let r = 0; r < rings.length; r++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = r * SEGMENTS + i;
      const b = r * SEGMENTS + ((i + 1) % SEGMENTS);
      if (r === rings.length - 1) face(a, b, rings.length * SEGMENTS);
      else {
        face(a, b, a + SEGMENTS);
        face(b, b + SEGMENTS, a + SEGMENTS);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const mix = (from: number, to: number, t: number) => from + (to - from) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Neck size as a share of the widest part of the crown. */
const NECK = {
  incisor: [0.7, 0.92],
  canine: [0.74, 0.92],
  premolar: [0.74, 0.84],
  molar: [0.8, 0.84],
};

/** Cusps on the unit crown: mesial, buccal and height in millimetres. */
const CUSPS: Record<'premolar' | 'molar', Point[]> = {
  premolar: [
    [0, 0.6, 2.2],
    [0, -0.6, 1.7],
  ],
  molar: [
    [0.5, 0.55, 2],
    [-0.5, 0.55, 1.9],
    [0.5, -0.55, 1.9],
    [-0.5, -0.55, 1.6],
  ],
};

/** Height of the biting surface relative to the crown height, at a point of the unit crown. */
function biteHeight(kind: ToothKind, x: number, z: number): number {
  if (kind === 'incisor') return -0.5 * Math.abs(x) ** 4;
  if (kind === 'canine') return -2.6 * Math.abs(x);
  return CUSPS[kind].reduce(
    (height, [cx, cz, top]) =>
      height + top * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (2 * 0.3 ** 2)),
    -1.9
  );
}

const WALL_RINGS = 16;
const TOP_RINGS = 10;

export interface CrownGeometry {
  geometry: BufferGeometry;
  /** The tooth surface of each triangle. */
  regions: Surface[];
}

export function crownGeometry(tooth: string): CrownGeometry {
  const kind = toothKind(tooth);
  const { width, depth, crown } = toothSize(tooth);
  const front = kind === 'incisor' || kind === 'canine';
  const neck = NECK[kind];
  const rings: Point[][] = [];

  const outline = (h: number) => {
    const swell = front
      ? smooth(Math.min(1, h * 1.35))
      : Math.sin(Math.min(1, h * 1.5) * (Math.PI / 2));
    const close = h > 0.65 ? smooth((h - 0.65) / 0.35) : 0;
    const rx = (width / 2) * (mix(neck[0]!, 1, swell) - close * (kind === 'incisor' ? 0.03 : 0.1));
    const rz = front
      ? (depth / 2) * mix(neck[1]!, 0.2, h ** 1.15)
      : (depth / 2) * (mix(neck[1]!, 1, swell) - close * 0.2);
    // Front teeth thin out from the tongue side, so the face stays nearly upright.
    return { rx, rz, shift: front ? ((depth / 2) * neck[1]! - rz) * 0.45 : 0 };
  };

  for (let r = 0; r <= WALL_RINGS; r++) {
    const h = r / WALL_RINGS;
    const { rx, rz, shift } = outline(h);
    rings.push(
      ring(rx, rz, mix(2.1, front ? 2.3 : 2.7, h)).map(([x, z]) => [
        x,
        h * crown + h ** 5 * biteHeight(kind, x / rx, z / rz),
        z + shift,
      ])
    );
  }
  const { rx, rz, shift } = outline(1);
  const rim = ring(rx, rz, front ? 2.3 : 2.7);
  for (let r = 1; r < TOP_RINGS; r++) {
    const share = 1 - r / TOP_RINGS;
    rings.push(
      rim.map(([x, z]) => [
        x * share,
        crown +
          biteHeight(kind, (x / rx) * share, (z / rz) * share) +
          (front ? (0.25 * r) / TOP_RINGS : 0),
        z * share + shift,
      ])
    );
  }

  const smoothGeometry = loft(rings, mirrorOf(tooth));
  const top: Surface = front ? 'I' : 'O';
  const topFrom = front ? WALL_RINGS - 2 : WALL_RINGS;
  const regions: Surface[] = [];
  for (let r = 0; r < rings.length; r++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const angle = ((i + 1) / SEGMENTS) * Math.PI * 2;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const side: Surface =
        Math.abs(c) > 1.3 * Math.abs(s) ? (c > 0 ? 'M' : 'D') : s > 0 ? 'B' : 'L';
      const region = r >= topFrom ? top : side;
      regions.push(region);
      if (r < rings.length - 1) regions.push(region);
    }
  }
  // Separate triangles give each surface a clean edge; the smooth normals are kept.
  const geometry = smoothGeometry.toNonIndexed();
  smoothGeometry.dispose();
  return { geometry, regions };
}

const mirrorOf = (tooth: string): [number, number] => {
  const { mesial, occlusal } = toothPlace(tooth);
  return [mesial, occlusal];
};

interface Root {
  x: number;
  z: number;
  rx: number;
  rz: number;
  /** How far the tip drifts from the start. */
  leanX: number;
  leanZ: number;
  length: number;
}

/** Shares of the tooth's half width, half depth and root length. */
function rootsOf(tooth: string): Root[] {
  const kind = toothKind(tooth);
  const upper = isUpper(tooth);
  const [nx, nz] = NECK[kind] as [number, number];
  const root = (
    x: number,
    z: number,
    rx: number,
    rz: number,
    leanX = 0,
    leanZ = 0,
    length = 1
  ) => ({
    ...{ x, z, rx, rz, leanX, leanZ, length },
  });
  if (kind === 'molar') {
    return upper
      ? [
          root(0.36, 0.34, 0.36, 0.4, 0.12, 0.12),
          root(-0.4, 0.34, 0.33, 0.38, -0.12, 0.1, 0.94),
          root(0, -0.36, 0.42, 0.42, 0, -0.35, 1.05),
        ]
      : [root(0.38, 0, 0.36, 0.68, 0.1), root(-0.38, 0, 0.36, 0.62, -0.1, 0, 0.94)];
  }
  if (tooth[1] === '4' && upper) {
    return [root(0, 0.34, 0.56, 0.42, 0, 0.12), root(0, -0.34, 0.54, 0.42, 0, -0.12, 0.95)];
  }
  return [root(0, 0, nx, nz)];
}

const ROOT_RINGS = 18;

function rootTube(tooth: string, root: Root, radius: (t: number) => [number, number], end = 1) {
  const { width, depth, root: length } = toothSize(tooth);
  const rings: Point[][] = [];
  for (let r = 0; r <= ROOT_RINGS; r++) {
    const t = (r / ROOT_RINGS) * end;
    const [rx, rz] = radius(t);
    // Tips curve slightly towards distal, as most roots do.
    const x = (root.x + root.leanX * t - 0.16 * t ** 2.5) * (width / 2);
    const z = (root.z + root.leanZ * t) * (depth / 2);
    rings.push(ring(rx, rz).map(([px, pz]) => [px + x, -t * length * root.length, pz + z]));
  }
  return loft(rings, mirrorOf(tooth));
}

export function rootGeometries(tooth: string): BufferGeometry[] {
  const { width, depth, root: length } = toothSize(tooth);
  const roots = rootsOf(tooth);
  const tubes = roots.map((root) =>
    rootTube(tooth, root, (t) => {
      const taper = (1 - 0.62 * t) * Math.sqrt(1 - Math.min(1, t) ** 8 * 0.98);
      return [root.rx * (width / 2) * taper, root.rz * (depth / 2) * taper];
    })
  );
  if (roots.length > 1) {
    // The shared trunk between the neck and the point where the roots part.
    const [nx, nz] = NECK[toothKind(tooth)] as [number, number];
    const rings = Array.from({ length: 8 }, (_, r): Point[] => {
      const t = r / 7;
      const taper = (1 - 0.1 * t) * Math.sqrt(1 - t ** 4 * 0.9);
      return ring(nx * (width / 2) * taper, nz * (depth / 2) * taper).map(([x, z]) => [
        x,
        -t * length * 0.32,
        z,
      ]);
    });
    tubes.push(loft(rings, mirrorOf(tooth)));
  }
  return tubes;
}

export function rootFillingGeometries(tooth: string): BufferGeometry[] {
  return rootsOf(tooth).map((root) =>
    rootTube(tooth, root, (t) => [0.75 * (1 - 0.55 * t), 0.75 * (1 - 0.55 * t)], 0.93)
  );
}

/** A threaded implant from the neck to the bone. */
export function implantGeometry(tooth: string): BufferGeometry {
  const { width, root } = toothSize(tooth);
  const radius = Math.min(2.3, width * 0.27);
  const length = Math.min(12, root);
  const down = -toothPlace(tooth).occlusal;
  const profile = [new Vector2(radius * 1.25, 0), new Vector2(radius, 1.4)];
  for (let y = 1.8; y < length - 1; y += 1) {
    const taper = 1 - 0.3 * (y / length);
    profile.push(new Vector2(radius * 0.8 * taper, y), new Vector2(radius * 1.12 * taper, y + 0.5));
  }
  profile.push(new Vector2(radius * 0.5, length), new Vector2(0, length));
  const geometry = new LatheGeometry(
    profile.map((point) => new Vector2(point.x, point.y * down)),
    28
  );
  return geometry;
}

/** The gum: a rounded ridge that follows the necks of the teeth. */
export function gumGeometry(upper: boolean): BufferGeometry {
  const teeth = TEETH.filter((tooth) => isUpper(tooth) === upper)
    .map((tooth) => ({ ...toothPlace(tooth), depth: toothSize(tooth).depth }))
    .sort((a, b) => a.distance - b.distance);
  const end = teeth.at(-1)!.distance + 8;
  const at = (distance: number) => {
    const next = teeth.findIndex((tooth) => tooth.distance >= distance);
    if (next <= 0) return next === 0 ? teeth[0]! : teeth.at(-1)!;
    const [a, b] = [teeth[next - 1]!, teeth[next]!];
    const t = smooth((distance - a.distance) / (b.distance - a.distance));
    return { y: mix(a.y, b.y, t), depth: mix(a.depth, b.depth, t) };
  };
  const steps = 160;
  const away = upper ? 1 : -1;
  const rings: Point[][] = [];
  for (let i = 0; i <= steps; i++) {
    const distance = mix(-end, end, i / steps);
    const { x, z, turn } = archPoint(upper, distance);
    const { y, depth } = at(distance);
    // The ridge narrows to a rounded end behind the last tooth.
    const tail = Math.sqrt(
      Math.max(0.02, 1 - Math.max(0, 1 - (end - Math.abs(distance)) / 8) ** 2)
    );
    rings.push(
      ring(depth * 0.62 * tail, 6 * tail, 2.4).map(([out, up]) => [
        x + Math.sin(turn) * out,
        y + away * 5 + up,
        z + Math.cos(turn) * out,
      ])
    );
  }
  return sweep(rings);
}

/** Like loft, for rings that travel sideways: closed at both ends, faces outwards. */
function sweep(rings: Point[][]): BufferGeometry {
  const index: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = r * SEGMENTS + i;
      const b = r * SEGMENTS + ((i + 1) % SEGMENTS);
      index.push(a, a + SEGMENTS, b, b, a + SEGMENTS, b + SEGMENTS);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(rings.flat(2)), 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
