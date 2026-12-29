import type { ChartEntry, Surface, ToothPosition } from '@dental/contracts';
import { FINDING_CODES, surfacesOf } from '@dental/contracts';
import { readFileSync } from 'node:fs';
import { Mesh, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { LOOKS } from '../finding-looks';
import { toothAppearance } from './appearance';
import { onTooth, paintedTooth, surfaceWeight } from './geometry';
import { TEETH } from './layout';
import { parseTeeth } from './model';
import { buildTooth } from './scene';

const file = readFileSync(new URL('../../../public/models/teeth.bin', import.meta.url));
const model = parseTeeth(new Uint8Array(file).buffer);
const shapeOf = (tooth: string) => model.teeth.get(tooth)!;

const entry = (tooth: string, surface: ChartEntry['surface'], state: string): ChartEntry => ({
  tooth,
  surface,
  state,
  findingId: 'f',
  updatedAt: '2026-12-29T00:00:00.000Z',
});

/** Positive when the faces of a closed shape point outwards. */
function signedVolume(geometry: BufferGeometry): number {
  const flat = geometry.toNonIndexed();
  const position = flat.getAttribute('position');
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  let volume = 0;
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    volume += a.dot(b.cross(c)) / 6;
  }
  return volume;
}

/** Where a finding on one surface is drawn, on average, in the mouth. */
function surfaceCentre(tooth: string, surface: Surface): Vector3 {
  const shape = shapeOf(tooth);
  const position = shape.geometry.getAttribute('position');
  const [sum, point] = [new Vector3(), new Vector3()];
  let total = 0;
  for (let i = 0; i < position.count; i++) {
    const weight = surfaceWeight(shape, point.fromBufferAttribute(position, i), surface);
    sum.addScaledVector(point, weight);
    total += weight;
  }
  expect(total).toBeGreaterThan(5);
  return sum.divideScalar(total).add(shape.neck);
}

describe('the anatomy model', () => {
  it('has 32 teeth, mirrored, with the patient’s right on the viewer’s left', () => {
    expect(model.teeth.size).toBe(32);
    for (const [right, left] of [
      ['16', '26'],
      ['11', '21'],
      ['48', '38'],
    ] as const) {
      const [a, b] = [shapeOf(right).neck, shapeOf(left).neck];
      expect(a.x).toBeLessThan(0);
      expect(b.x).toBeCloseTo(-a.x);
      expect(b.z).toBeCloseTo(a.z);
    }
    expect(shapeOf('16').neck.y).toBeGreaterThan(shapeOf('46').neck.y);
    expect(shapeOf('11').neck.z).toBeGreaterThan(shapeOf('18').neck.z);
  });

  it.each(TEETH)('%s is a solid tooth of a believable size, facing the right way', (tooth) => {
    const shape = shapeOf(tooth);
    // Cubic millimetres; the smallest are lower incisors, the largest upper molars.
    expect(signedVolume(shape.geometry)).toBeGreaterThan(200);
    expect(signedVolume(shape.geometry)).toBeLessThan(2000);
    expect(shape.width).toBeGreaterThan(4.5);
    expect(shape.width).toBeLessThan(14);
    expect(shape.crown + shape.root).toBeLessThan(35);
    expect(Math.sign(shape.occlusal.y)).toBe(tooth < '30' ? -1 : 1);
    expect(shape.buccal.dot(new Vector3(shape.neck.x, 0, shape.neck.z + 15))).toBeGreaterThan(0);
    const [m, o, b] = [shape.mesial, shape.occlusal, shape.buccal];
    for (const dot of [m.dot(o), o.dot(b), b.dot(m)]) expect(dot).toBeCloseTo(0, 2);
    expect(shape.canals.length).toBeGreaterThan(0);
    // No stray points far from the tooth.
    shape.geometry.computeBoundingSphere();
    expect(shape.geometry.boundingSphere!.radius).toBeLessThan(22);
  });

  it.each(TEETH)('%s shows each surface on the correct side', (tooth) => {
    const middle = new Vector3(0, 0, 40);
    const level = (point: Vector3) => point.clone().setY(0);
    expect(level(surfaceCentre(tooth, 'M')).distanceTo(middle)).toBeLessThan(
      level(surfaceCentre(tooth, 'D')).distanceTo(middle)
    );
    const outwards = (point: Vector3) => Math.hypot(point.x, point.z + 15);
    expect(outwards(surfaceCentre(tooth, 'B'))).toBeGreaterThan(
      outwards(surfaceCentre(tooth, 'L'))
    );
    const shape = shapeOf(tooth);
    const bite = surfaceCentre(tooth, surfacesOf(tooth).includes('O') ? 'O' : 'I');
    expect(onTooth(shape, bite.sub(shape.neck)).height).toBeGreaterThan(0.6);
  });

  it('paints a finding on its surface and leaves the root alone', () => {
    const shape = shapeOf('16');
    const plain = paintedTooth(shape, toothAppearance([], '16')).getAttribute('color');
    const caries = paintedTooth(
      shape,
      toothAppearance([entry('16', 'O', 'caries')], '16')
    ).getAttribute('color');
    const position = shape.geometry.getAttribute('position');
    const point = new Vector3();
    let changed = 0;
    for (let i = 0; i < position.count; i++) {
      const same = Math.abs(plain.getY(i) - caries.getY(i)) < 1e-6;
      const { height } = onTooth(shape, point.fromBufferAttribute(position, i));
      if (height < 0.6) expect(same).toBe(true);
      if (!same) changed++;
    }
    expect(changed).toBeGreaterThan(50);
  });
});

describe('what is recorded is what is shown', () => {
  const look = (...states: string[]) =>
    toothAppearance(
      states.map((state) => entry('36', null, state)),
      '36'
    );

  it('leaves unrecorded teeth plain', () => {
    expect(toothAppearance([entry('16', 'O', 'caries')], '26')).toEqual({
      body: 'natural',
      buried: null,
      crown: null,
      paint: [],
      marks: [],
      rootFilling: null,
      post: null,
      turned: false,
      level: 'in_line',
    });
  });

  it('paints a problem over the treatment on the same surface', () => {
    const entries = [entry('16', 'O', 'caries'), entry('16', 'O', 'restoration')];
    expect(toothAppearance(entries, '16').paint.map(({ color }) => color)).toEqual([
      LOOKS.restoration.color,
      LOOKS.caries.color,
    ]);
  });

  it('shows whole-tooth states, several at once', () => {
    expect(look('missing').body).toBe('missing');
    expect(look('pontic').body).toBe('hanging');
    expect(look('retained_root').body).toBe('root');
    expect(look('impacted')).toMatchObject({ body: 'natural', level: 'impacted' });
    expect(look('over_erupted').level).toBe('above');
    expect(look('implant', 'crown')).toMatchObject({ body: 'implant', crown: LOOKS.crown.color });
    expect(look('crown', 'root_canal_treated', 'periapical_lesion', 'mobility')).toMatchObject({
      crown: LOOKS.crown.color,
      rootFilling: LOOKS.root_canal_treated.color,
      marks: [{ zone: 'tip' }, { zone: 'ring' }],
    });
  });

  it('gives every finding something to see: on the tooth, or a label', () => {
    for (const code of FINDING_CODES) {
      if (code === 'sound') continue;
      const changes = JSON.stringify(look(code)) !== JSON.stringify(look());
      expect(changes || LOOKS[code].zone === 'label', code).toBe(true);
    }
  });

  it('hides old surface findings on a missing tooth', () => {
    const entries = [entry('16', 'O', 'caries'), entry('16', null, 'missing')];
    expect(toothAppearance(entries, '16').paint).toEqual([]);
  });
});

describe('buildTooth', () => {
  const build = (tooth: string, state?: string | string[], position?: ToothPosition) =>
    buildTooth(
      shapeOf(tooth),
      state ? [state].flat().map((each) => entry(tooth, null, each)) : [],
      tooth,
      position
    );
  const parts = (...states: string[]) =>
    build('16', states).children.flatMap((child) => (child.userData.part as string) ?? []);

  it('draws several findings on one tooth', () => {
    expect(parts('crown', 'root_canal_treated', 'post', 'abscess', 'mobility')).toEqual([
      ...['crown', 'root', 'filling', 'filling', 'filling', 'post'],
      ...['gum', 'ring'],
    ]);
    expect(parts('periapical_lesion')).toEqual(['tooth', 'tip', 'tip', 'tip']);
    expect(parts('pontic')).toEqual(['crown']);
    expect(parts('retained_root')).toEqual(['root']);
  });

  it('puts an infection at the root tips', () => {
    const { occlusal, root } = shapeOf('16');
    for (const child of build('16', 'periapical_lesion').children) {
      if (child.userData.part !== 'tip') continue;
      expect(child.position.dot(occlusal)).toBeLessThan(-root * 0.6);
    }
  });

  it('names the object by tooth number', () => {
    expect(build('16').name).toBe('Tooth_16');
  });

  it('shows an implant instead of a root, root fillings inside it, and a ghost for a gap', () => {
    expect(parts()).toEqual(['tooth']);
    expect(parts('implant')).toEqual(['crown', 'implant']);
    expect(parts('missing')).toEqual(['ghost']);
    expect(parts('root_canal_treated')).toEqual(['crown', 'root', 'filling', 'filling', 'filling']);
  });

  /** The middle of the biting surface in the mouth. */
  const biteOf = (tooth: string, state?: string, position?: ToothPosition) => {
    const group = build(tooth, state, position);
    group.updateMatrixWorld(true);
    expect(group.children[0]).toBeInstanceOf(Mesh);
    const { occlusal, crown } = shapeOf(tooth);
    return group.localToWorld(occlusal.clone().multiplyScalar(crown));
  };

  it('sinks an impacted tooth away from the bite, tipped towards mesial', () => {
    for (const tooth of ['18', '28', '38', '48']) {
      const [plain, impacted] = [biteOf(tooth), biteOf(tooth, 'impacted')];
      const { occlusal, mesial } = shapeOf(tooth);
      const moved = impacted.sub(plain);
      expect(moved.dot(occlusal)).toBeLessThan(-8);
      expect(moved.dot(mesial)).toBeGreaterThan(3);
    }
  });

  it('tips and sinks a tooth as the dentist placed it, on every side of the mouth', () => {
    for (const tooth of ['16', '26', '36', '46']) {
      const straight = biteOf(tooth);
      const forwards = biteOf(tooth, undefined, { tooth, tip: 30, level: 'in_line' });
      const backwards = biteOf(tooth, undefined, { tooth, tip: -30, level: 'in_line' });
      // Towards the midline is towards the front for a molar.
      expect(forwards.z).toBeGreaterThan(straight.z + 2);
      expect(backwards.z).toBeLessThan(straight.z - 2);
      const along = (level: ToothPosition['level']) =>
        biteOf(tooth, undefined, { tooth, tip: 0, level }).dot(shapeOf(tooth).occlusal);
      expect(along('above')).toBeGreaterThan(along('in_line'));
      expect(along('in_line')).toBeGreaterThan(along('below'));
      expect(along('below')).toBeGreaterThan(along('buried'));
    }
  });
});
