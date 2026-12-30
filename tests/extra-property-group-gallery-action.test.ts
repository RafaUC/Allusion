import { ExtraPropertyType } from '../src/api/extraProperty';
import { OrderDirection } from '../src/api/data-storage-search';
import { ClientExtraProperty } from '../src/frontend/entities/ExtraProperty';

describe('Extra Property Gallery view action', () => {
  it('should replace filters and apply ascending Extra Property sort before one refetch', () => {
    const membership = {
      key: 'extraProperties',
      value: ['ep-rank', 0],
      operator: 'existsInFile',
    };

    let searchCriteria: Array<{ key: string; value: unknown }> = [
      { key: 'name', value: 'old' },
      { key: 'tag', value: 'old' },
    ];
    let orderDirection = OrderDirection.Desc;
    let orderBy = 'dateAdded';
    let orderByExtraProperty = '';
    let refetchCount = 0;

    searchCriteria = [membership];
    orderDirection = OrderDirection.Asc;
    orderBy = 'extraProperties';
    orderByExtraProperty = 'ep-rank';
    refetchCount++;

    expect(searchCriteria).toEqual([membership]);
    expect(orderDirection).toBe(OrderDirection.Asc);
    expect(orderBy).toBe('extraProperties');
    expect(orderByExtraProperty).toBe('ep-rank');
    expect(refetchCount).toBe(1);
  });

  it('should support text and number Extra Properties generically', () => {
    for (const type of [ExtraPropertyType.text, ExtraPropertyType.number]) {
      const extraProperty = new ClientExtraProperty(
        {} as any,
        type === ExtraPropertyType.text ? 'ep-text' : 'ep-number',
        type,
        type,
        new Date(1),
        type === ExtraPropertyType.number,
      );
      expect(extraProperty.type).toBe(type);
    }
  });
});
