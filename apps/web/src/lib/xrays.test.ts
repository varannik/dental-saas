import { describe, expect, it } from 'vitest';
import { coverBetween, coverPixels, fileProblem } from './xrays';

describe('fileProblem', () => {
  it('accepts JPEG and PNG up to 20 MB', () => {
    expect(fileProblem({ size: 1000, type: 'image/jpeg' })).toBeNull();
    expect(fileProblem({ size: 1000, type: 'application/dicom' })).toBe('wrongType');
    expect(fileProblem({ size: 21 * 1024 * 1024, type: 'image/png' })).toBe('tooLarge');
  });
});

describe('covers', () => {
  it('works in every drag direction and stays inside the image', () => {
    const cover = { x: 0.25, y: 0, width: 0.5, height: 0.5 };
    expect(coverBetween({ x: 0.75, y: 0.5 }, { x: 0.25, y: -0.3 })).toEqual(cover);
    expect(coverBetween({ x: 0.25, y: 0 }, { x: 0.75, y: 0.5 })).toEqual(cover);
    expect(coverBetween({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.9 })).toBeNull();
  });

  it('rounds outwards, so nothing shows at the edges', () => {
    expect(coverPixels({ x: 0.1003, y: 0.1003, width: 0.2, height: 0.2 }, 1000, 1000)).toEqual({
      left: 100,
      top: 100,
      width: 201,
      height: 201,
    });
  });
});
