/// <reference types="jest" />
import { ExtraPropertyDTO, ExtraPropertyType } from '../src/api/extraProperty';
import ExtraPropertyStore from '../src/frontend/stores/ExtraPropertyStore';
import type { TaggingServiceExtraPropertyDefinition } from '../src/frontend/stores/ExtraPropertyStore';

interface UiStoreStub {
  taggingServiceExtraPropertyIds: string[];
  taggingServiceOverwriteExtraProperties: boolean;
}

function createStore(properties: ExtraPropertyDTO[] = [], uiStore?: UiStoreStub) {
  const backend = {
    fetchExtraProperties: async () => properties,
    createExtraProperty: async () => {},
    saveExtraProperty: async () => {},
    removeExtraProperties: async () => {},
  };
  const uiStoreStub: UiStoreStub = uiStore ?? {
    taggingServiceExtraPropertyIds: [],
    taggingServiceOverwriteExtraProperties: false,
  };
  const store = new ExtraPropertyStore(backend as any, { uiStore: uiStoreStub } as any);
  return { store, uiStore: uiStoreStub };
}

describe('ExtraPropertyStore tagging service helpers', () => {
  const definitions: TaggingServiceExtraPropertyDefinition[] = [
    { id: 'ep-mood', name: 'Mood', type: ExtraPropertyType.text },
    { id: 'ep-count', name: 'People count', type: ExtraPropertyType.number },
  ];

  describe('buildTaggingServiceRequestBody', () => {
    it('omits extraProperties when nothing is offered', () => {
      const { store } = createStore();
      const body = store.buildTaggingServiceRequestBody('C:\\images\\a.jpg', []);
      expect(body).toEqual({ file: 'C:\\images\\a.jpg' });
      expect('extraProperties' in body).toBe(false);
    });

    it('includes the offered definitions when non-empty without mutating the input', () => {
      const { store } = createStore();
      const offered = definitions.map((definition) => ({ ...definition }));
      const body = store.buildTaggingServiceRequestBody('C:\\images\\a.jpg', offered);
      expect(body).toEqual({
        file: 'C:\\images\\a.jpg',
        extraProperties: definitions,
      });
      expect(body.extraProperties).not.toBe(offered);
      expect(body.extraProperties?.[0]).not.toBe(offered[0]);
      expect(offered).toEqual(definitions);
    });
  });

  describe('parseTaggingServiceExtraProperties', () => {
    it('accepts valid text and number values and trims text', () => {
      const { store } = createStore();
      const parsed = store.parseTaggingServiceExtraProperties(
        { 'ep-mood': '  calm  ', 'ep-count': 2 },
        definitions,
      );
      expect(parsed).toEqual({
        values: { 'ep-mood': 'calm', 'ep-count': 2 },
        ignored: [],
      });
    });

    it('caps text values at the defensive maximum length', () => {
      const { store } = createStore();
      const longText = 'a'.repeat(550);
      const parsed = store.parseTaggingServiceExtraProperties({ 'ep-mood': longText }, definitions);
      expect(parsed.values['ep-mood']).toHaveLength(500);
    });

    it('ignores unknown ids and invalid or non-matching values', () => {
      const { store } = createStore();
      const parsed = store.parseTaggingServiceExtraProperties(
        {
          'ep-unknown': 'value',
          'ep-mood': '   ',
          'ep-count': '2',
        },
        definitions,
      );
      expect(parsed.values).toEqual({});
      expect(parsed.ignored).toEqual(['ep-unknown', 'ep-mood', 'ep-count']);
    });

    it('ignores non-finite numbers and wrong text types', () => {
      const { store } = createStore();
      const parsed = store.parseTaggingServiceExtraProperties(
        {
          'ep-mood': 123,
          'ep-count': Number.POSITIVE_INFINITY,
        },
        definitions,
      );
      expect(parsed.values).toEqual({});
      expect(parsed.ignored).toEqual(['ep-mood', 'ep-count']);
    });

    it('tolerates missing, non-object and array payloads', () => {
      const { store } = createStore();
      expect(store.parseTaggingServiceExtraProperties(undefined, definitions)).toEqual({
        values: {},
        ignored: [],
      });
      expect(store.parseTaggingServiceExtraProperties(null, definitions)).toEqual({
        values: {},
        ignored: [],
      });
      expect(store.parseTaggingServiceExtraProperties(['x'], definitions)).toEqual({
        values: {},
        ignored: [],
      });
    });
  });

  describe('shouldApplyTaggingServiceExtraProperty', () => {
    it('keeps existing values when overwrite is disabled', () => {
      const { store } = createStore();
      expect(store.shouldApplyTaggingServiceExtraProperty(true)).toBe(false);
      expect(store.shouldApplyTaggingServiceExtraProperty(false)).toBe(true);
    });

    it('always applies when overwrite is enabled', () => {
      const { store, uiStore } = createStore();
      uiStore.taggingServiceOverwriteExtraProperties = true;
      expect(store.shouldApplyTaggingServiceExtraProperty(true)).toBe(true);
      expect(store.shouldApplyTaggingServiceExtraProperty(false)).toBe(true);
    });
  });

  describe('shouldRetryTaggingRequestWithoutExtraProperties', () => {
    it('retries validation-style rejections only when properties were offered', () => {
      const { store } = createStore();
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(400, 1)).toBe(true);
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(422, 2)).toBe(true);
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(400, 0)).toBe(false);
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(422, 0)).toBe(false);
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(500, 1)).toBe(false);
      expect(store.shouldRetryTaggingRequestWithoutExtraProperties(401, 1)).toBe(false);
    });
  });

  describe('getTaggingServiceExtraPropertyDefinitions', () => {
    it('resolves selected ids to existing definitions in selection order', async () => {
      const uiStore: UiStoreStub = {
        taggingServiceExtraPropertyIds: ['ep-count', 'ep-missing', 'ep-mood'],
        taggingServiceOverwriteExtraProperties: false,
      };
      const { store } = createStore(
        [
          {
            id: 'ep-mood',
            name: 'Mood',
            type: ExtraPropertyType.text,
            dateAdded: new Date(0),
          },
          {
            id: 'ep-count',
            name: 'People count',
            type: ExtraPropertyType.number,
            dateAdded: new Date(0),
          },
        ],
        uiStore,
      );
      await store.init();
      expect(store.getTaggingServiceExtraPropertyDefinitions()).toEqual([
        definitions[1],
        definitions[0],
      ]);
    });
  });
});
