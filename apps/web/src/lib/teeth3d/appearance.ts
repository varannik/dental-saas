import {
  FINDINGS,
  isGap,
  type ChartEntry,
  type FindingCode,
  type Surface,
  type ToothLevel,
} from '@dental/contracts';
import { toothView } from '../chart';
import { lookOf, type Zone } from '../finding-looks';

/** What the 3D model shows for a tooth. Only recorded chart entries change it. */
export interface ToothAppearance {
  /** hanging: a bridge or denture tooth, without a root. root: what is left after the crown. */
  body: 'natural' | 'missing' | 'hanging' | 'implant' | 'root';
  /** A tooth still in the bone, in the colour of the reason. */
  buried: string | null;
  /** An artificial crown. */
  crown: string | null;
  /** Painted on the tooth, the most important last. */
  paint: { color: string; zone: Zone; surface: Surface | null }[];
  /** Drawn beside the tooth. */
  marks: { color: string; zone: 'tip' | 'gum' | 'bone' | 'ring' }[];
  /** The colour of the root filling, which is drawn inside a see-through root. */
  rootFilling: string | null;
  post: string | null;
  turned: boolean;
  /** How high it stands, when a finding says so. */
  level: ToothLevel | 'impacted';
}

export const COLORS = {
  enamel: '#fdfcf9',
  root: '#dcd8d2',
  position: '#2f74f5',
} as const;

const ARTIFICIAL_CROWNS = [
  'crown',
  'temporary_crown',
  'defective_crown',
  'pontic',
  'denture_tooth',
];
const LEVELS: Record<string, ToothAppearance['level']> = {
  impacted: 'impacted',
  unerupted: 'buried',
  partially_erupted: 'below',
  over_erupted: 'above',
  under_erupted: 'below',
};

/** Treatment is painted first, so that a problem on the same spot stays visible. */
const isTreatment = ({ state }: ChartEntry) =>
  FINDINGS[state as FindingCode]?.group === 'treatment';

export const treatmentFirst = (entries: ChartEntry[]): ChartEntry[] => [
  ...entries.filter(isTreatment),
  ...entries.filter((entry) => !isTreatment(entry)),
];

export function toothAppearance(entries: ChartEntry[], tooth: string): ToothAppearance {
  const view = toothView(entries, tooth);
  const has = (state: string) => view.tooth.some((entry) => entry.state === state);
  const colorIf = (...states: string[]) => {
    const found = states.find(has);
    return found ? lookOf(found).color : null;
  };
  const gap = view.tooth.find((entry) => isGap(entry.state));
  const paint: ToothAppearance['paint'] = [];
  const marks: ToothAppearance['marks'] = [];
  for (const { state, surface } of treatmentFirst([
    ...view.tooth,
    ...Object.values(view.surfaces).flat(),
  ])) {
    const { color, zone } = lookOf(state);
    if (zone === 'tip' || zone === 'gum' || zone === 'bone' || zone === 'ring') {
      marks.push({ color, zone });
    } else if (zone !== 'body' && zone !== 'label' && !ARTIFICIAL_CROWNS.includes(state)) {
      paint.push({ color, zone, surface });
    }
  }
  const standing = Object.keys(LEVELS).find(has);
  return {
    body: gap
      ? gap.state === 'missing'
        ? 'missing'
        : 'hanging'
      : has('implant')
        ? 'implant'
        : has('retained_root')
          ? 'root'
          : 'natural',
    buried: colorIf('impacted', 'unerupted', 'partially_erupted'),
    crown: colorIf(...ARTIFICIAL_CROWNS),
    paint,
    marks,
    rootFilling: colorIf('root_canal_faulty', 'root_canal_treated'),
    post: colorIf('post'),
    turned: has('rotated'),
    level: standing ? LEVELS[standing]! : 'in_line',
  };
}
