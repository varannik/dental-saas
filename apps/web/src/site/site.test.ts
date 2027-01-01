import { describe, expect, it } from 'vitest';
import en from '../messages/site/en.json';
import fa from '../messages/site/fa.json';
import molarEn from '../messages/molar/en.json';
import molarFa from '../messages/molar/fa.json';
import { language, translator } from './locale';
import { allTeeth, arch, toothInfo } from './teeth';

describe('the public site', () => {
  it('has every text in both languages, and starts in Persian', () => {
    const shape = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(shape)
        : typeof value === 'object' && value !== null
          ? Object.fromEntries(
              Object.entries(value)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([key, each]) => [key, shape(each)])
            )
          : typeof value;
    expect(shape(fa)).toEqual(shape(en));
    expect(shape(molarFa)).toEqual(shape(molarEn));
    expect([language(), language('de'), language('en')]).toEqual(['fa', 'fa', 'en']);
  });

  it('fills in values and refuses unknown texts', () => {
    expect(translator(en)('consent', { days: '30' })).toContain('up to 30 days');
    expect(() => translator(en)('nothing')).toThrow(/nothing/);
  });

  it('keeps anatomical sides, whatever the reading direction', () => {
    expect(new Set(allTeeth).size).toBe(52);
    expect(arch('primary', 'lower')).toEqual([85, 84, 83, 82, 81, 71, 72, 73, 74, 75]);
    expect(toothInfo(54).type).toBe(6);
    expect(toothInfo(41).side).toBe('right');
    expect(() => toothInfo(59)).toThrow();
  });
});
