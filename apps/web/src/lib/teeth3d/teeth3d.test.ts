import type { ChartEntry } from '@dental/contracts';
import { Box3, Mesh, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { STATE_COLORS } from '../chart';
import { COLORS, toothAppearance } from './appearance';
import {
  crownGeometry,
  gumGeometry,
  implantGeometry,
  rootFillingGeometries,
  rootGeometries,
} from './geometry';
import { TEETH, toothPlace } from './layout';
import { buildTooth } from './scene';

const entry = (tooth: string, surface: ChartEntry['surface'], state: string): ChartEntry => ({
  tooth,
  surface,
  state,
  findingId: 'f',
  updatedAt: '2026-12-29T00:00:00.000Z',
});

/** Positive when the faces of a closed shape point outwards. */
function signedVolume(geometry: BufferGeometry): number {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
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

/** Where the triangles of one tooth surface are, on average, in the mouth. */
function surfaceCentre(tooth: string, surface: string): Vector3 {
  const { geometry, regions } = crownGeometry(tooth);
  const position = geometry.getAttribute('position');
  const sum = new Vector3();
  let count = 0;
  regions.forEach((region, triangle) => {
    if (region !== surface) return;
    for (let i = 0; i < 3; i++) {
      sum.add(new Vector3().fromBufferAttribute(position, triangle * 3 + i));
      count++;
    }
  });
  const { x, y, z, turn } = toothPlace(tooth);
  return sum
    .divideScalar(count)
    .applyAxisAngle(new Vector3(0, 1, 0), turn)
    .add(new Vector3(x, y, z));
}

describe('layout', () => {
  it('mirrors left and right, with the patient’s right on the viewer’s left', () => {
    expect(TEETH).toHaveLength(32);
    for (const [right, left] of [
      ['16', '26'],
      ['11', '21'],
      ['48', '38'],
    ] as const) {
      const [a, b] = [toothPlace(right), toothPlace(left)];
      expect(a.x).toBeLessThan(0);
      expect(b.x).toBeCloseTo(-a.x);
      expect(b.z).toBeCloseTo(a.z);
    }
    expect(toothPlace('16').y).toBeGreaterThan(0);
    expect(toothPlace('46').y).toBeLessThan(0);
    expect(toothPlace('11').z).toBeGreaterThan(toothPlace('18').z);
  });
});

describe('tooth shapes', () => {
  it.each(TEETH)('%s has finite, outward-facing shapes and a region per triangle', (tooth) => {
    const crown = crownGeometry(tooth);
    expect(crown.regions).toHaveLength(crown.geometry.getAttribute('position').count / 3);
    const shapes = [crown.geometry, ...rootGeometries(tooth), ...rootFillingGeometries(tooth)];
    for (const shape of shapes) {
      expect([...shape.getAttribute('position').array].every(Number.isFinite)).toBe(true);
      expect(signedVolume(shape)).toBeGreaterThan(0);
    }
    expect([...implantGeometry(tooth).getAttribute('position').array].every(Number.isFinite)).toBe(
      true
    );
  });

  it('closes the gum around both arches', () => {
    expect(signedVolume(gumGeometry(true))).toBeGreaterThan(0);
    expect(signedVolume(gumGeometry(false))).toBeGreaterThan(0);
  });

  it.each(TEETH)('%s has each surface on the correct side', (tooth) => {
    const front = Number(tooth[1]) <= 3;
    const mesial = surfaceCentre(tooth, 'M');
    const distal = surfaceCentre(tooth, 'D');
    // Along the arch, mesial is nearer to the midline at the front.
    const midline = new Vector3(0, mesial.y, 40);
    expect(mesial.distanceTo(midline)).toBeLessThan(distal.distanceTo(midline));
    const outwards = (point: Vector3) => Math.hypot(point.x, point.z + 10);
    expect(outwards(surfaceCentre(tooth, 'B'))).toBeGreaterThan(
      outwards(surfaceCentre(tooth, 'L'))
    );
    // The biting edges of both arches face each other.
    const bite = surfaceCentre(tooth, front ? 'I' : 'O');
    expect(Math.abs(bite.y)).toBeLessThan(Math.abs(toothPlace(tooth).y));
  });
});

describe('what is recorded is what is shown', () => {
  it('leaves unrecorded teeth plain', () => {
    expect(toothAppearance([entry('16', 'O', 'caries')], '26')).toEqual({
      body: 'natural',
      crownColor: COLORS.enamel,
      surfaces: {},
      rootFilled: false,
      mobile: false,
    });
  });

  it('colours only the recorded surface', () => {
    const look = toothAppearance([entry('16', 'O', 'caries')], '16');
    expect(look.surfaces).toEqual({ O: STATE_COLORS.caries });
    expect(look.crownColor).toBe(COLORS.enamel);
  });

  it('shows whole-tooth states', () => {
    const look = (state: string) => toothAppearance([entry('36', null, state)], '36');
    expect(look('missing').body).toBe('missing');
    expect(look('implant').body).toBe('implant');
    expect(look('impacted').body).toBe('impacted');
    expect(look('crown').crownColor).toBe(COLORS.crown);
    expect(look('fracture').crownColor).toBe(STATE_COLORS.fracture);
    expect(look('watch').crownColor).toBe(STATE_COLORS.watch);
    expect(look('root_canal_treated').rootFilled).toBe(true);
    expect(look('mobility').mobile).toBe(true);
  });

  it('hides old surface findings on a missing tooth', () => {
    const entries = [entry('16', 'O', 'caries'), entry('16', null, 'missing')];
    expect(toothAppearance(entries, '16').surfaces).toEqual({});
  });
});

describe('buildTooth', () => {
  const roots = (state?: string) =>
    buildTooth(state ? [entry('16', null, state)] : [], '16', true).children.filter(
      (child) => child.userData.root
    ).length;

  it('names the object by tooth number', () => {
    expect(buildTooth([], '16', true).name).toBe('Tooth_16');
  });

  it('replaces roots with an implant and leaves none on a missing tooth', () => {
    expect(roots()).toBe(4); // three roots and their trunk
    expect(roots('implant')).toBe(1);
    expect(roots('missing')).toBe(0);
    expect(roots('root_canal_treated')).toBe(7);
  });

  it('sinks an impacted tooth away from the bite, tipped towards mesial', () => {
    for (const tooth of ['18', '28', '38', '48']) {
      const place = toothPlace(tooth);
      const impacted = buildTooth([entry(tooth, null, 'impacted')], tooth, true);
      expect(Math.abs(impacted.position.y)).toBeGreaterThan(Math.abs(place.y));
      const crown = new Box3().setFromObject(impacted.children[0] as Mesh, true);
      const middle = crown.getCenter(new Vector3());
      // Mesial of a third molar is forwards.
      expect(middle.z).toBeGreaterThan(impacted.position.z);
    }
  });
});
