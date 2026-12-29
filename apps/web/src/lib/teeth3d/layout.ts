import {
  isAnterior,
  PERMANENT_TEETH,
  type ToothLevel,
  type ToothPosition,
} from '@dental/contracts';

export const TEETH: readonly string[] = [...PERMANENT_TEETH.upper, ...PERMANENT_TEETH.lower];

/** The 3D object of a tooth. Everything finds teeth by this name, never by position. */
export const toothObjectName = (tooth: string) => `Tooth_${tooth}`;

export const isUpper = (tooth: string) => tooth[0] === '1' || tooth[0] === '2';
export const isPatientRight = (tooth: string) => tooth[0] === '1' || tooth[0] === '4';
export const biteSurface = (tooth: string) => (isAnterior(tooth) ? 'I' : 'O');

/** How far a tooth stands from the biting line, in millimetres of the model. */
export const SUNK: Record<ToothLevel, number> = { above: -2.5, in_line: 0, below: 4, buried: 10 };

/** Without a position from a review, "impacted" is only a sign: sunk and tipped mesially. */
export const IMPACTED: Omit<ToothPosition, 'tooth'> = { tip: 35, level: 'buried' };
