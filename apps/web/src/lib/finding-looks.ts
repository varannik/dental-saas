import type { FindingCode } from '@dental/contracts';

/** How each finding looks: its colour, the part of the tooth it marks, and its short name. */

/**
 * Painted on the tooth: crown, bite, neck, collar (the root next to the gum), root, apex.
 * Drawn beside it: tip, gum and bone are soft balls, ring goes around the neck.
 * body changes the tooth itself, and label is only named.
 */
export type Zone =
  | 'crown'
  | 'bite'
  | 'neck'
  | 'collar'
  | 'root'
  | 'apex'
  | 'tip'
  | 'gum'
  | 'bone'
  | 'ring'
  | 'body'
  | 'label';

export interface Look {
  color: string;
  zone: Zone;
  /** For the small diagram. */
  short: string;
}

const look = (color: string, zone: Zone, short: string): Look => ({ color, zone, short });
const POSITION = '#2f74f5';

export const LOOKS: Record<Exclude<FindingCode, 'sound'>, Look> = {
  caries: look('#dc2626', 'crown', 'Car'),
  caries_secondary: look('#be123c', 'crown', 'Sec'),
  caries_root: look('#9f1239', 'collar', 'RC'),
  caries_arrested: look('#7f1d1d', 'crown', 'Arr'),
  caries_early: look('#fb7185', 'crown', 'WS'),

  fracture: look('#ea580c', 'crown', 'Fx'),
  crack: look('#c2410c', 'crown', 'Crk'),
  wear: look('#b45309', 'bite', 'Wr'),
  attrition: look('#a16207', 'bite', 'Att'),
  erosion: look('#d97706', 'crown', 'Ero'),
  abrasion: look('#92400e', 'neck', 'Abr'),
  abfraction: look('#78350f', 'neck', 'Abf'),
  hypoplasia: look('#eab308', 'crown', 'Hyp'),
  fluorosis: look('#ca9a5b', 'crown', 'Flu'),
  discoloration: look('#8d8378', 'crown', 'Dis'),
  shape_anomaly: look('#64748b', 'label', 'Shp'),
  sensitivity: look('#0ea5e9', 'neck', 'Sen'),

  periapical_lesion: look('#ef4444', 'tip', 'PA'),
  abscess: look('#b91c1c', 'gum', 'Abs'),
  fistula: look('#be185d', 'gum', 'Fis'),
  pulp_exposed: look('#e11d48', 'bite', 'Pex'),
  nonvital: look('#57534e', 'root', 'NV'),
  percussion_pain: look('#f43f5e', 'label', 'TTP'),
  root_fracture: look('#ea580c', 'root', 'RFx'),
  root_resorption: look('#c2410c', 'apex', 'Res'),
  canal_calcified: look('#a8a29e', 'root', 'Cal'),

  plaque: look('#facc15', 'neck', 'Plq'),
  calculus: look('#a3872b', 'neck', 'Tar'),
  gum_inflammation: look('#f87171', 'neck', 'Gin'),
  gum_overgrowth: look('#fb7185', 'neck', 'Gov'),
  recession: look('#f97316', 'collar', 'Rec'),
  bone_loss: look('#c2410c', 'collar', 'BL'),
  furcation: look('#9a3412', 'collar', 'Fur'),
  mobility: look('#0d9488', 'ring', 'Mob'),
  pericoronitis: look('#ef4444', 'neck', 'Per'),
  peri_implantitis: look('#dc2626', 'ring', 'PI'),
  bone_lesion: look('#7f1d1d', 'bone', 'Bon'),
  soft_tissue_lesion: look('#db2777', 'gum', 'Les'),

  missing: look('#94a3b8', 'body', 'X'),
  retained_root: look('#a16207', 'body', 'Rt'),
  impacted: look('#a78bfa', 'body', 'Imc'),
  unerupted: look('#8b9cf6', 'body', 'Une'),
  partially_erupted: look('#93a5fd', 'body', 'PE'),
  retained_primary: look('#7c3aed', 'label', 'Pri'),
  supernumerary: look('#7c3aed', 'label', '+1'),

  rotated: look(POSITION, 'label', 'Rot'),
  crowded: look(POSITION, 'label', 'Crd'),
  spaced: look(POSITION, 'label', 'Gap'),
  over_erupted: look(POSITION, 'label', 'Ovr'),
  under_erupted: look(POSITION, 'label', 'Und'),
  crossbite: look(POSITION, 'label', 'Xb'),
  ectopic: look(POSITION, 'label', 'Ect'),

  restoration: look('#2563eb', 'crown', 'Fil'),
  inlay_onlay: look('#1d4ed8', 'crown', 'Inl'),
  temporary_restoration: look('#60a5fa', 'crown', 'TF'),
  sealant: look('#38bdf8', 'bite', 'Sea'),
  veneer: look('#7dd3fc', 'crown', 'Ven'),
  crown: look('#e0a63a', 'crown', 'Cr'),
  temporary_crown: look('#f0cf87', 'crown', 'TCr'),
  pontic: look('#d9a441', 'body', 'Pon'),
  denture_tooth: look('#e9a8d0', 'body', 'Den'),
  implant: look('#8b95a5', 'body', 'Imp'),
  root_canal_treated: look('#db2777', 'body', 'RCT'),
  post: look('#475569', 'body', 'Pst'),

  defective_restoration: look('#4338ca', 'crown', 'FF'),
  defective_crown: look('#b45309', 'crown', 'FCr'),
  root_canal_faulty: look('#86198f', 'body', 'FRC'),
  broken_instrument: look('#334155', 'apex', 'Ins'),

  watch: look('#ca8a04', 'crown', 'W'),
  other: look('#475569', 'label', '?'),
};

const UNKNOWN = look('#64748b', 'label', '?');

export const lookOf = (state: string): Look =>
  Object.hasOwn(LOOKS, state) ? LOOKS[state as keyof typeof LOOKS] : UNKNOWN;
