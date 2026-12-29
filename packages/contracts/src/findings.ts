import type { ChartEntry, Surface } from './chart.js';

/**
 * Everything a dentist can record on a tooth, and how findings live together on the chart.
 * A tooth holds many findings at once: a crown, a root filling and an infection at the root tip
 * are all true together. A new finding ends only what it makes untrue.
 */

/** The parts of the list, in the order the screens show them. */
export const FINDING_GROUPS = [
  'decay',
  'damage',
  'root',
  'gum',
  'presence',
  'position',
  'treatment',
  'failed',
  'other',
] as const;
export type FindingGroup = (typeof FINDING_GROUPS)[number];

interface Rule {
  /** Whether it applies to surfaces, the whole tooth or either. */
  scope: 'surface' | 'tooth' | 'either';
  group: FindingGroup;
  /** What it ends at the same place, such as a filling ending the caries it repaired. */
  ends?: readonly string[];
  /** It can be recorded where no tooth stands. */
  gap?: true;
}

const DECAY = ['caries', 'caries_secondary', 'caries_root', 'caries_arrested', 'caries_early'];
const REPAIRED = [...DECAY, 'fracture', 'crack', 'pulp_exposed', 'sealant', 'watch'];
const FILLINGS = ['restoration', 'inlay_onlay', 'temporary_restoration', 'defective_restoration'];
const CROWNS = ['crown', 'temporary_crown', 'defective_crown', 'veneer'];

/** "sound" clears the place. Every other code is also the state it leaves on the chart. */
export const FINDINGS = {
  sound: { scope: 'either', group: 'other', gap: true },

  caries: { scope: 'surface', group: 'decay', ends: ['caries_arrested', 'caries_early', 'watch'] },
  caries_secondary: { scope: 'surface', group: 'decay', ends: ['watch'] },
  caries_root: { scope: 'surface', group: 'decay', ends: ['watch'] },
  caries_arrested: { scope: 'surface', group: 'decay', ends: ['caries', 'caries_early', 'watch'] },
  caries_early: { scope: 'surface', group: 'decay', ends: ['watch'] },

  fracture: { scope: 'either', group: 'damage', ends: ['crack', 'watch'] },
  crack: { scope: 'either', group: 'damage', ends: ['watch'] },
  wear: { scope: 'either', group: 'damage' },
  attrition: { scope: 'either', group: 'damage' },
  erosion: { scope: 'either', group: 'damage' },
  abrasion: { scope: 'either', group: 'damage' },
  abfraction: { scope: 'either', group: 'damage' },
  hypoplasia: { scope: 'either', group: 'damage' },
  fluorosis: { scope: 'either', group: 'damage' },
  discoloration: { scope: 'either', group: 'damage' },
  shape_anomaly: { scope: 'tooth', group: 'damage' },
  sensitivity: { scope: 'either', group: 'damage' },

  periapical_lesion: { scope: 'tooth', group: 'root' },
  abscess: { scope: 'tooth', group: 'root' },
  fistula: { scope: 'tooth', group: 'root' },
  pulp_exposed: { scope: 'tooth', group: 'root' },
  nonvital: { scope: 'tooth', group: 'root' },
  percussion_pain: { scope: 'tooth', group: 'root' },
  root_fracture: { scope: 'tooth', group: 'root' },
  root_resorption: { scope: 'tooth', group: 'root' },
  canal_calcified: { scope: 'tooth', group: 'root' },

  plaque: { scope: 'either', group: 'gum' },
  calculus: { scope: 'either', group: 'gum' },
  gum_inflammation: { scope: 'either', group: 'gum' },
  gum_overgrowth: { scope: 'either', group: 'gum' },
  recession: { scope: 'either', group: 'gum' },
  bone_loss: { scope: 'either', group: 'gum' },
  furcation: { scope: 'tooth', group: 'gum' },
  mobility: { scope: 'tooth', group: 'gum' },
  pericoronitis: { scope: 'tooth', group: 'gum' },
  peri_implantitis: { scope: 'tooth', group: 'gum' },
  bone_lesion: { scope: 'tooth', group: 'gum', gap: true },
  soft_tissue_lesion: { scope: 'tooth', group: 'gum', gap: true },

  missing: { scope: 'tooth', group: 'presence', gap: true },
  retained_root: { scope: 'tooth', group: 'presence' },
  impacted: { scope: 'tooth', group: 'presence' },
  unerupted: { scope: 'tooth', group: 'presence' },
  partially_erupted: { scope: 'tooth', group: 'presence' },
  retained_primary: { scope: 'tooth', group: 'presence', gap: true },
  supernumerary: { scope: 'tooth', group: 'presence', gap: true },

  rotated: { scope: 'tooth', group: 'position' },
  crowded: { scope: 'tooth', group: 'position', ends: ['spaced'] },
  spaced: { scope: 'tooth', group: 'position', ends: ['crowded'] },
  over_erupted: { scope: 'tooth', group: 'position', ends: ['under_erupted'] },
  under_erupted: { scope: 'tooth', group: 'position', ends: ['over_erupted'] },
  crossbite: { scope: 'tooth', group: 'position' },
  ectopic: { scope: 'tooth', group: 'position' },

  restoration: { scope: 'surface', group: 'treatment', ends: [...REPAIRED, ...FILLINGS] },
  inlay_onlay: { scope: 'surface', group: 'treatment', ends: [...REPAIRED, ...FILLINGS] },
  temporary_restoration: {
    scope: 'surface',
    group: 'treatment',
    ends: [...REPAIRED, ...FILLINGS],
  },
  veneer: { scope: 'tooth', group: 'treatment', ends: [...REPAIRED, ...CROWNS] },
  crown: { scope: 'tooth', group: 'treatment', ends: [...REPAIRED, ...CROWNS] },
  temporary_crown: { scope: 'tooth', group: 'treatment', ends: [...REPAIRED, ...CROWNS] },
  pontic: { scope: 'tooth', group: 'treatment', gap: true },
  denture_tooth: { scope: 'tooth', group: 'treatment', gap: true },
  implant: { scope: 'tooth', group: 'treatment' },
  root_canal_treated: {
    scope: 'tooth',
    group: 'treatment',
    ends: ['root_canal_faulty', 'pulp_exposed', 'watch'],
  },
  post: { scope: 'tooth', group: 'treatment' },
  sealant: { scope: 'either', group: 'treatment', ends: ['watch'] },

  defective_restoration: { scope: 'surface', group: 'failed', ends: [...FILLINGS, 'watch'] },
  defective_crown: { scope: 'tooth', group: 'failed', ends: [...CROWNS, 'watch'] },
  root_canal_faulty: {
    scope: 'tooth',
    group: 'failed',
    ends: ['root_canal_treated', 'pulp_exposed', 'watch'],
  },
  broken_instrument: { scope: 'tooth', group: 'failed' },

  watch: { scope: 'either', group: 'other' },
  /** For what the list does not name; it needs a note. */
  other: { scope: 'either', group: 'other', gap: true },
} as const satisfies Record<string, Rule>;

export type FindingCode = keyof typeof FINDINGS;
export const FINDING_CODES = Object.keys(FINDINGS) as FindingCode[];

const ruleOf = (state: string): Rule | undefined =>
  Object.hasOwn(FINDINGS, state) ? FINDINGS[state as FindingCode] : undefined;

/** What a finding leaves on the chart; null clears the place. */
export function stateOf(code: FindingCode): string | null {
  return code === 'sound' ? null : code;
}

/** No tooth stands here. */
export const GAP_STATES = ['missing', 'pontic', 'denture_tooth'] as const;
export const isGap = (state: string): boolean => (GAP_STATES as readonly string[]).includes(state);

/** What stands at the place. Only one of these is true at a time. */
const STANDS = [
  ...GAP_STATES,
  'implant',
  'retained_root',
  'impacted',
  'unerupted',
  'partially_erupted',
] as string[];

/** What an implant can have too; the rest belonged to the tooth it replaced. */
const ON_IMPLANT = [
  ...CROWNS,
  'peri_implantitis',
  'mobility',
  'plaque',
  'calculus',
  'gum_inflammation',
  'gum_overgrowth',
  'recession',
  'bone_loss',
];

interface Place {
  surface: Surface | null;
  state: string;
}

/** Whether recording `next` makes `old`, on the same tooth, untrue. */
function ends(next: Place, old: Place): boolean {
  const [rule, oldRule] = [ruleOf(next.state), ruleOf(old.state)];
  if (next.surface === old.surface) {
    if (next.state === old.state || rule?.ends?.includes(old.state)) return true;
  }
  if (next.state !== old.state && STANDS.includes(next.state) && STANDS.includes(old.state)) {
    return true;
  }
  // What only a tooth can have says that a tooth stands here, and the other way round.
  if (isGap(old.state) && !rule?.gap) return true;
  if (isGap(next.state)) return !oldRule?.gap;
  if (next.state === 'implant') return !oldRule?.gap && !ON_IMPLANT.includes(old.state);
  if (next.state === 'retained_root') {
    return (oldRule?.group === 'treatment' || oldRule?.group === 'failed') && !inRoot(old.state);
  }
  return false;
}

/** Treatment that stays in a root when the crown is gone. */
const inRoot = (state: string) =>
  ['root_canal_treated', 'root_canal_faulty', 'post', 'broken_instrument'].includes(state);

export interface ChartChange {
  tooth: string;
  /** Null for the whole tooth. */
  surface: Surface | null;
  /** The new state, or null when something ended. */
  state: string | null;
  /** The one state that ended; without it, everything at the place did. */
  endedState?: string | null;
}

/** The entries that are still true after a change. The new state itself is not added. */
export function entriesAfter<Entry extends Place & { tooth: string }>(
  entries: readonly Entry[],
  { tooth, surface, state, endedState }: ChartChange
): Entry[] {
  return entries.filter((entry) => {
    if (entry.tooth !== tooth) return true;
    if (state !== null) return !ends({ surface, state }, entry);
    if (endedState) return entry.surface !== surface || entry.state !== endedState;
    return surface !== null && entry.surface !== surface;
  });
}

interface Recorded {
  code: FindingCode;
  surfaces?: readonly Surface[];
}
const placesOf = ({ code, surfaces }: Recorded): Place[] =>
  (surfaces?.length ? surfaces : [null]).map((surface) => ({ surface, state: code }));

/** Whether two findings cannot both be true of one tooth, such as missing and crown. */
export function findingsConflict(a: Recorded, b: Recorded): boolean {
  if (a.code === b.code) return false;
  return placesOf(a).some((one) =>
    placesOf(b).some((other) => ends(one, other) && ends(other, one))
  );
}

/**
 * Findings seen at one moment are all true, so none may end another: a filling with new caries
 * keeps both. Recorded in this order, none does.
 */
export function inRecordingOrder<Item extends { code: FindingCode }>(items: readonly Item[]) {
  const rank = ({ code }: Item) => {
    const place = FINDING_CODES.indexOf(code);
    if (STANDS.includes(code)) return place;
    const treatment = ['treatment', 'failed'].includes(FINDINGS[code].group);
    return place + (treatment ? 1 : 2) * FINDING_CODES.length;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/** For the screens: the order of the list, unknown states last. */
export function byListOrder(a: Pick<ChartEntry, 'state'>, b: Pick<ChartEntry, 'state'>): number {
  const place = ({ state }: Pick<ChartEntry, 'state'>) => {
    const rule = ruleOf(state);
    return rule
      ? FINDING_GROUPS.indexOf(rule.group) * 100 + FINDING_CODES.indexOf(state as FindingCode)
      : Number.MAX_SAFE_INTEGER;
  };
  return place(a) - place(b);
}
