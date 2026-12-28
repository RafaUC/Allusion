import { parseFiniteRank } from '../src/frontend/stores/ExtraPropertyStore';

describe('group rank logic', () => {
  it('should validate finite direct ranks and reject invalid input', () => {
    expect(parseFiniteRank('')).toBeUndefined();
    expect(parseFiniteRank('abc')).toBeUndefined();
    expect(parseFiniteRank('NaN')).toBeUndefined();
    expect(parseFiniteRank('Infinity')).toBeUndefined();
    expect(parseFiniteRank('-1.25')).toBe(-1.25);
    expect(parseFiniteRank('0')).toBe(0);
  });

  it('should accept zero and negative finite ranks', () => {
    expect(parseFiniteRank('0')).toBe(0);
    expect(parseFiniteRank('-3.75')).toBe(-3.75);
  });
});
