import { getContentWidth } from '../src/frontend/containers/ContentView/geometry';

describe('content width', () => {
  it('should reserve the inspector width in the legacy layout only when it is open', () => {
    expect(getContentWidth(1000, 250, true, false)).toBe(750);
    expect(getContentWidth(1000, 250, false, false)).toBe(1000);
  });

  it('should use the full measured width when the inspector is a separate dock panel', () => {
    expect(getContentWidth(1000, 250, true, true)).toBe(1000);
    expect(getContentWidth(1000, 250, false, true)).toBe(1000);
  });
});
