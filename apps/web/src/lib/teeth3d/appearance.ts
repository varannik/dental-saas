import type { ChartEntry, Surface } from '@dental/contracts';
import { STATE_COLORS, toothView } from '../chart';

/** What the 3D model shows for a tooth. Only recorded chart entries change it. */
export interface ToothAppearance {
  body: 'natural' | 'missing' | 'implant' | 'impacted';
  crownColor: string;
  surfaces: Partial<Record<Surface, string>>;
  /** The root filling is drawn inside a see-through root. */
  rootFilled: boolean;
  /** A ring at the neck. */
  mobile: boolean;
}

export const COLORS = {
  enamel: '#f6f0e2',
  root: '#e3cfa6',
  gum: '#e58f97',
  crown: '#e0a63a',
  rootFilling: '#db2777',
  implant: '#8b95a5',
  impacted: '#a78bfa',
  mobility: '#0d9488',
  missing: '#94a3b8',
} as const;

export function toothAppearance(entries: ChartEntry[], tooth: string): ToothAppearance {
  const view = toothView(entries, tooth);
  const state = view.tooth;
  const surfaces: ToothAppearance['surfaces'] = {};
  if (state !== 'missing') {
    for (const [surface, value] of Object.entries(view.surfaces)) {
      surfaces[surface as Surface] = STATE_COLORS[value] ?? COLORS.missing;
    }
  }
  return {
    body: state === 'missing' || state === 'implant' || state === 'impacted' ? state : 'natural',
    crownColor:
      state === 'crown'
        ? COLORS.crown
        : state === 'impacted'
          ? COLORS.impacted
          : ((state && STATE_COLORS[state]) ?? COLORS.enamel),
    surfaces,
    rootFilled: state === 'root_canal_treated',
    mobile: state === 'mobility',
  };
}
