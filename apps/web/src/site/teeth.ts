export type Dentition = 'permanent' | 'primary';
export type Jaw = 'upper' | 'lower';
export function arch(dentition: Dentition, jaw: Jaw) {
  // Viewed facing the patient. Language direction never flips anatomical sides.
  const n = dentition === 'primary' ? 5 : 8;
  const offset = dentition === 'primary' ? 40 : 0;
  const right = offset + (jaw === 'upper' ? 10 : 40);
  const left = offset + (jaw === 'upper' ? 20 : 30);
  return Array.from({ length: n * 2 }, (_, i) => (i < n ? right + n - i : left + i - n + 1));
}
export const allTeeth = (['permanent', 'primary'] as const).flatMap((d) => [
  ...arch(d, 'upper'),
  ...arch(d, 'lower'),
]);
export const isTooth = (id: number) => allTeeth.includes(id);
export function toothInfo(id: number) {
  if (!isTooth(id)) throw Error('Invalid FDI');
  const q = Math.floor(id / 10),
    pos = id % 10;
  return {
    dentition: q > 4 ? 'primary' : 'permanent',
    jaw: [1, 2, 5, 6].includes(q) ? 'upper' : 'lower',
    side: [1, 4, 5, 8].includes(q) ? 'right' : 'left',
    type: q > 4 && pos > 3 ? pos + 2 : pos,
  } as const;
}
