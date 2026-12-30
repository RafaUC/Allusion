import { ExtraPropertyType } from '../src/api/extraProperty';
import {
  filterExtraPropertiesForSelector,
  prioritizeExtraPropertiesForSelector,
} from '../src/frontend/components/ExtraPropertySelector';
import { ClientExtraProperty } from '../src/frontend/entities/ExtraProperty';
import { createGroupPresenceCriterion } from '../src/frontend/containers/AdvancedSearch/data';

function createExtraProperty(id: string, name: string, type: ExtraPropertyType, isGroup: boolean) {
  return new ClientExtraProperty(
    {
      save: jest.fn(),
      deleteExtraProperty: jest.fn(),
    } as any,
    id,
    type,
    name,
    new Date(1),
    isGroup,
  );
}

describe('Extra Property group search criteria', () => {
  it('should create an exists-in-file criterion with a numeric rank placeholder', () => {
    const criterion = createGroupPresenceCriterion(undefined, 'group-1');

    expect(criterion.key).toBe('extraProperties');
    expect(criterion.value).toEqual(['group-1', 0]);
    expect(criterion.operator).toBe('existsInFile');
  });

  it('should filter group-only selectors and preserve ordinary selector behavior', () => {
    const numericGroup = createExtraProperty(
      'group-1',
      'Comic references',
      ExtraPropertyType.number,
      true,
    );
    const numericProperty = createExtraProperty(
      'number-1',
      'Page count',
      ExtraPropertyType.number,
      false,
    );
    const textProperty = createExtraProperty('text-1', 'Caption', ExtraPropertyType.text, false);

    expect(
      filterExtraPropertiesForSelector([numericGroup, numericProperty, textProperty], '', true),
    ).toEqual([numericGroup]);
    expect(
      filterExtraPropertiesForSelector([numericGroup, numericProperty, textProperty], '', false),
    ).toEqual([numericGroup, numericProperty, textProperty]);
  });

  it('should filter groups by name in group-only mode', () => {
    const matchingGroup = createExtraProperty(
      'group-1',
      'Comic references',
      ExtraPropertyType.number,
      true,
    );
    const otherGroup = createExtraProperty('group-2', 'Moodboard', ExtraPropertyType.number, true);

    expect(filterExtraPropertiesForSelector([matchingGroup, otherGroup], 'comic', true)).toEqual([
      matchingGroup,
    ]);
  });

  it('should keep text properties out of group-only selectors', () => {
    const textGroupMarker = createExtraProperty('text-1', 'Caption', ExtraPropertyType.text, true);

    expect(filterExtraPropertiesForSelector([textGroupMarker], '', true)).toEqual([]);
  });

  it('should prioritize selected properties without changing their relative order', () => {
    const first = createExtraProperty(
      'group-1',
      'Comic references',
      ExtraPropertyType.number,
      true,
    );
    const second = createExtraProperty('group-2', 'Moodboard', ExtraPropertyType.number, true);
    const third = createExtraProperty('group-3', 'Characters', ExtraPropertyType.number, true);

    expect(prioritizeExtraPropertiesForSelector([first, second, third], [third, first])).toEqual([
      first,
      third,
      second,
    ]);
  });

  it('should allow toggling numeric properties between groups and ordinary properties', () => {
    const numericProperty = createExtraProperty(
      'number-1',
      'Page count',
      ExtraPropertyType.number,
      false,
    );

    expect(numericProperty.isGroup).toBe(false);
    expect(filterExtraPropertiesForSelector([numericProperty], '', true)).toEqual([]);

    numericProperty.setIsGroup(true);

    expect(numericProperty.isGroup).toBe(true);
    expect(numericProperty.serialize().isGroup).toBe(true);
    expect(filterExtraPropertiesForSelector([numericProperty], '', true)).toEqual([
      numericProperty,
    ]);

    numericProperty.setIsGroup(false);

    expect(numericProperty.isGroup).toBe(false);
    expect(numericProperty.serialize().isGroup).toBe(false);
    expect(filterExtraPropertiesForSelector([numericProperty], '', true)).toEqual([]);
  });

  it('should keep text properties out of groups when toggled', () => {
    const textProperty = createExtraProperty('text-1', 'Caption', ExtraPropertyType.text, false);

    textProperty.setIsGroup(true);

    expect(textProperty.isGroup).toBe(false);
    expect(textProperty.serialize().isGroup).toBe(false);
  });
});
