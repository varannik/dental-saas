import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { isPatientRight, isUpper, TEETH } from './layout';

/**
 * The anatomy file, public/models/teeth.bin: real tooth and jaw shapes of a typical adult, not of
 * the patient. scripts/build-teeth.py makes it from BodyParts3D (CC BY 4.0) and describes its
 * layout. Millimetres; x to the viewer's right, y up, z towards the viewer. The file holds the
 * patient's right side; the left is its mirror image.
 */

export interface ToothShape {
  /** Around the neck, where crown and root meet. */
  geometry: BufferGeometry;
  /** Per point, 1 in the open and less where neighbours keep the light out. */
  shade: Float32Array;
  neck: Vector3;
  /** Unit directions: to the biting surface, to the midline along the arch, and outwards. */
  occlusal: Vector3;
  mesial: Vector3;
  buccal: Vector3;
  crown: number;
  root: number;
  width: number;
  depth: number;
  /** The middle of each root, from its tip to the neck. */
  canals: Vector3[][];
}

export interface TeethModel {
  teeth: ReadonlyMap<string, ToothShape>;
  jaws: { upper: BufferGeometry; lower: BufferGeometry };
}

type Triple = [number, number, number];
interface Part {
  name: string;
  scale: number;
  vertices: number;
  indices: number;
  positions: number;
  index: number;
  shade?: number;
}
interface ToothPart extends Part {
  shade: number;
  neck: Triple;
  occlusal: Triple;
  mesial: Triple;
  buccal: Triple;
  crown: number;
  root: number;
  width: number;
  depth: number;
  canals: Triple[][];
}

export function parseTeeth(file: ArrayBuffer): TeethModel {
  const headerLength = new DataView(file).getUint32(0, true);
  const { parts } = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headerLength))) as {
    parts: Part[];
  };
  const start = 4 + headerLength;
  const find = (name: string) => {
    const part = parts.find((each) => each.name === name);
    if (!part) throw new Error(`The anatomy file has no part "${name}".`);
    return part;
  };

  const geometryOf = (part: Part, flip: 1 | -1) => {
    const raw = new Int16Array(file, start + part.positions, part.vertices * 3);
    const position = Float32Array.from(raw, (value, i) =>
      i % 3 === 0 ? value * part.scale * flip : value * part.scale
    );
    const index = new Uint16Array(file, start + part.index, part.indices).slice();
    if (flip === -1) {
      for (let i = 0; i < index.length; i += 3) {
        [index[i], index[i + 1]] = [index[i + 1]!, index[i]!];
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.computeVertexNormals();
    return geometry;
  };

  const teeth = new Map(
    TEETH.map((tooth): [string, ToothShape] => {
      const flip = isPatientRight(tooth) ? 1 : -1;
      const part = find(`${isUpper(tooth) ? 1 : 4}${tooth[1]}`) as ToothPart;
      const vector = ([x, y, z]: Triple) => new Vector3(x * flip, y, z);
      const shade = new Uint8Array(file, start + part.shade, part.vertices);
      return [
        tooth,
        {
          geometry: geometryOf(part, flip),
          shade: Float32Array.from(shade, (value) => value / 255),
          neck: vector(part.neck),
          occlusal: vector(part.occlusal),
          mesial: vector(part.mesial),
          buccal: vector(part.buccal),
          crown: part.crown,
          root: part.root,
          width: part.width,
          depth: part.depth,
          canals: part.canals.map((line) => line.map(vector)),
        },
      ];
    })
  );
  return {
    teeth,
    jaws: { upper: geometryOf(find('upper'), 1), lower: geometryOf(find('lower'), 1) },
  };
}

let loading: Promise<TeethModel> | null = null;

/** Loaded once for all charts; a failed load is tried again next time. */
export function loadTeeth(): Promise<TeethModel> {
  loading ??= fetch('/models/teeth.bin')
    .then((response) => {
      if (!response.ok) throw new Error(`The anatomy file answered ${response.status}.`);
      return response.arrayBuffer();
    })
    .then(parseTeeth)
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}
