import type { DiagnosisCode, FindingCode, PerioSite, Surface } from '@dental/contracts';
import { withClinic, type Pool } from '../../platform/db.js';

/**
 * The dental vocabulary that biases speech recognition (V2, ADR 0005): spoken names of
 * findings, diagnoses, surfaces, sites and perio terms, then the clinic's own catalog. Built per
 * clinic, so a procedure a clinic adds is recognised too. English only until V9 adds locales.
 */

/** "Other" needs a written note, so it has no spoken name. */
export type SpokenFinding = Exclude<FindingCode, 'other'>;

export const EN_FINDINGS: Record<SpokenFinding, string[]> = {
  sound: ['sound'],
  caries: ['caries', 'decay'],
  restoration: ['restoration'],
  fracture: ['fracture'],
  watch: ['watch'],
  missing: ['missing'],
  crown: ['crown'],
  root_canal_treated: ['root canal treated'],
  implant: ['implant'],
  impacted: ['impacted'],
  mobility: ['mobility'],
  caries_secondary: ['secondary caries', 'recurrent caries'],
  caries_root: ['root caries'],
  caries_arrested: ['arrested caries'],
  caries_early: ['white spot', 'early caries', 'white spot lesion'],
  crack: ['crack', 'crack line'],
  wear: ['tooth wear', 'worn'],
  attrition: ['attrition'],
  erosion: ['erosion'],
  abrasion: ['abrasion'],
  abfraction: ['abfraction'],
  hypoplasia: ['hypoplasia', 'enamel defect'],
  fluorosis: ['fluorosis'],
  discoloration: ['discoloration', 'discoloured', 'discolored', 'discolouration'],
  shape_anomaly: ['shape anomaly', 'peg shaped'],
  sensitivity: ['sensitivity', 'sensitive'],
  periapical_lesion: ['periapical lesion', 'apical lesion', 'periapical radiolucency'],
  abscess: ['abscess'],
  fistula: ['fistula', 'sinus tract'],
  pulp_exposed: ['pulp exposure', 'exposed pulp'],
  nonvital: ['non vital', 'nonvital'],
  percussion_pain: ['tender to percussion', 'percussion pain'],
  root_fracture: ['root fracture', 'fractured root'],
  root_resorption: ['root resorption', 'resorption'],
  canal_calcified: ['calcified canal', 'calcified'],
  plaque: ['plaque'],
  calculus: ['calculus', 'tartar'],
  gum_inflammation: ['gum inflammation', 'inflamed gum', 'gingival inflammation'],
  gum_overgrowth: ['gum overgrowth', 'gingival overgrowth', 'gingival hyperplasia'],
  recession: ['recession', 'gum recession'],
  bone_loss: ['bone loss'],
  furcation: ['furcation', 'furcation involvement'],
  pericoronitis: ['pericoronitis'],
  peri_implantitis: ['peri implantitis', 'periimplantitis'],
  bone_lesion: ['bone lesion', 'cyst'],
  soft_tissue_lesion: ['soft tissue lesion', 'ulcer'],
  retained_root: ['retained root', 'root remnant', 'remaining root'],
  unerupted: ['unerupted'],
  partially_erupted: ['partially erupted'],
  retained_primary: ['retained primary tooth', 'retained baby tooth'],
  supernumerary: ['supernumerary', 'extra tooth'],
  rotated: ['rotated', 'rotation'],
  crowded: ['crowded', 'crowding'],
  spaced: ['spacing', 'diastema'],
  over_erupted: ['over erupted', 'overerupted'],
  under_erupted: ['infraocclusion', 'under erupted'],
  crossbite: ['crossbite', 'cross bite'],
  ectopic: ['ectopic'],
  inlay_onlay: ['inlay', 'onlay'],
  temporary_restoration: ['temporary filling', 'temporary restoration'],
  sealant: ['sealant', 'fissure sealant'],
  veneer: ['veneer'],
  temporary_crown: ['temporary crown'],
  pontic: ['pontic', 'bridge tooth'],
  denture_tooth: ['denture tooth'],
  post: ['post'],
  defective_restoration: ['defective filling', 'defective restoration', 'faulty filling'],
  defective_crown: ['defective crown', 'faulty crown'],
  root_canal_faulty: ['faulty root canal', 'failed root canal'],
  broken_instrument: ['broken instrument', 'separated instrument', 'fractured instrument'],
};

/** Always sent as keyterms. The others fill what room the clinic's own catalog leaves. */
const CORE_FINDINGS = [
  'caries',
  'restoration',
  'fracture',
  'root_canal_treated',
  'impacted',
  'mobility',
] as const satisfies readonly SpokenFinding[];

export const EN_DIAGNOSES: Record<Exclude<DiagnosisCode, 'other'>, string[]> = {
  caries_enamel: ['enamel caries'],
  caries_dentine: ['dentine caries'],
  reversible_pulpitis: ['reversible pulpitis'],
  irreversible_pulpitis: ['irreversible pulpitis'],
  pulp_necrosis: ['pulp necrosis'],
  apical_periodontitis: ['apical periodontitis'],
  apical_abscess: ['apical abscess'],
  cracked_tooth: ['cracked tooth'],
  tooth_wear: ['tooth wear', 'attrition', 'erosion'],
  dentine_hypersensitivity: ['dentine hypersensitivity'],
  gingivitis: ['gingivitis'],
  periodontitis: ['periodontitis'],
  pericoronitis: ['pericoronitis'],
};

export const EN_SURFACES: Record<Surface, string[]> = {
  M: ['mesial'],
  O: ['occlusal'],
  I: ['incisal'],
  D: ['distal'],
  B: ['buccal', 'facial'],
  L: ['lingual', 'palatal'],
};

export const EN_SITES: Record<PerioSite, string[]> = {
  MB: ['mesiobuccal'],
  B: ['buccal'],
  DB: ['distobuccal'],
  ML: ['mesiolingual'],
  L: ['lingual'],
  DL: ['distolingual'],
};

const EN_GENERAL = [
  // "Tooth sixteen" is heard as "two sixteen" in noise without it.
  'tooth',
  'pocket depth',
  'probing',
  'bleeding',
  'millimetres',
  'molar',
  'premolar',
  'incisor',
  'canine',
  'quadrant',
];

/**
 * Everyday words that recognition gets right anyway. As keyterms they only pull ordinary speech
 * towards dental readings ("pull", "post", "watch"), so they are left out; they stay in the
 * vocabulary the benchmark scores.
 */
// prettier-ignore
const COMMON_WORDS = new Set([
  'sound', 'watch', 'missing', 'decay', 'bleeding', 'pull', 'extract', 'post', 'partial',
  'exam', 'check-up', 'checkup', 'cap', 'bridge', 'cleaning', 'x-ray', 'filling', 'crown',
  'implant', 'erosion', 'facial', 'crack', 'worn', 'sensitive', 'rotated', 'rotation', 'crowded',
  'spacing', 'crowding', 'recession',
]);

export interface VocabularyProcedure {
  name: string;
  aliases: string[];
}

/** Deepgram nova-3 keyterm prompting allows about 500 tokens; stay well inside it. */
export const MAX_KEYTERMS = 100;
const MAX_WORDS = 300;

/** "Root canal treatment, molar" is said as "root canal treatment": drop the qualifier. */
const spoken = (name: string) => name.split(',')[0]!.trim();

/**
 * Clinical terms first, then procedure names, then their aliases; no duplicates, initials or
 * everyday words. `forScoring` keeps everything, for the benchmark's critical words.
 */
export function buildKeyterms(
  procedures: VocabularyProcedure[],
  max = MAX_KEYTERMS,
  forScoring = false
): string[] {
  const ordered = [
    ...CORE_FINDINGS.flatMap((code) => EN_FINDINGS[code]),
    ...Object.values(EN_DIAGNOSES).flat(),
    ...Object.values(EN_SURFACES).flat(),
    ...Object.values(EN_SITES).flat(),
    ...EN_GENERAL,
    ...procedures.map((procedure) => spoken(procedure.name)),
    ...procedures.flatMap((procedure) => procedure.aliases),
    ...Object.values(EN_FINDINGS).flat(),
  ];
  const seen = new Set<string>();
  const terms: string[] = [];
  let words = 0;
  for (const raw of ordered) {
    const term = raw.trim().replace(/\s+/g, ' ');
    const key = term.toLowerCase();
    // Initials such as "PA" or "RCT" bias towards false matches in ordinary speech.
    if (term.length < 4 || /^[A-Z]{2,}$/.test(term) || seen.has(key)) continue;
    if (!forScoring && COMMON_WORDS.has(key)) continue;
    const count = term.split(' ').length;
    if (terms.length >= max || words + count > MAX_WORDS) break;
    seen.add(key);
    terms.push(term);
    words += count;
  }
  return terms;
}

/** Every term, uncapped: what the benchmark counts as a critical word. */
export function allTerms(procedures: VocabularyProcedure[]): string[] {
  return buildKeyterms(procedures, Number.POSITIVE_INFINITY, true);
}

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; terms: Promise<string[]> }>();

/** The clinic's keyterms, from its visible catalog; cached for a few minutes. */
export function clinicKeyterms(pool: Pool, clinicId: string): Promise<string[]> {
  const hit = cache.get(clinicId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.terms;
  const terms = withClinic(pool, clinicId, async (client) => {
    const { rows } = await client.query<VocabularyProcedure>(
      `SELECT name, aliases FROM catalog.procedure_types WHERE active ORDER BY clinic_id NULLS LAST, name`
    );
    return buildKeyterms(rows);
  });
  cache.set(clinicId, { at: Date.now(), terms });
  terms.catch(() => cache.delete(clinicId));
  return terms;
}
