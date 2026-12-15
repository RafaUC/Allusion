import {
  LAYER_CSS_VARIABLES,
  LAYER_ORDER,
  LAYER_Z_INDEX,
  applyLayerTokens,
} from '../src/frontend/layout/layers';

describe('per-document layer tokens', () => {
  it('keeps one deterministic order from dock content to toasts', () => {
    for (let index = 1; index < LAYER_ORDER.length; index += 1) {
      const previous = LAYER_ORDER[index - 1];
      const current = LAYER_ORDER[index];
      expect(LAYER_Z_INDEX[current]).toBeGreaterThan(LAYER_Z_INDEX[previous]);
    }
    expect(LAYER_ORDER[0]).toBe('dockContent');
    expect(LAYER_ORDER[LAYER_ORDER.length - 1]).toBe('toast');
  });

  it('applies every layer as a CSS custom property on the document root', () => {
    const applied: Record<string, string> = {};
    const document = {
      documentElement: {
        style: {
          setProperty: (name: string, value: string) => {
            applied[name] = value;
          },
        },
      },
    } as unknown as Document;

    applyLayerTokens(document);

    for (const layer of LAYER_ORDER) {
      expect(applied[LAYER_CSS_VARIABLES[layer]]).toBe(String(LAYER_Z_INDEX[layer]));
    }
  });
});
