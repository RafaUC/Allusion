import React from 'react';
import { observer } from 'mobx-react-lite';

import { OrderBy, OrderDirection } from 'src/api/data-storage-search';
import { FileDTO } from 'src/api/file';
import { ExtraPropertyType } from 'src/api/extraProperty';
import { IconSet } from 'widgets/icons';
import { KeyCombo } from 'widgets/KeyCombo';
import { MenuButton, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSubItem } from 'widgets/menus';
import { getThumbnailSize } from '../ContentView/utils';
import { MenuCheckboxItem, MenuDivider, MenuSliderItem } from 'widgets/menus/menu-items';
import { useStore } from 'src/frontend/contexts/StoreContext';
import { ExtraPropertySelector } from 'src/frontend/components/ExtraPropertySelector';
import { ClientExtraProperty } from 'src/frontend/entities/ExtraProperty';
import {
  ClientExtraPropertySearchCriteria,
  ClientFileSearchCriteria,
} from 'src/frontend/entities/SearchCriteria';
import { ClientSearchGroup, isClientSearchGroup } from 'src/frontend/entities/SearchItem';
import { useComputed } from 'src/frontend/hooks/mobx';

// Tooltip info
const enum Tooltip {
  View = 'Change view content panel',
  Filter = 'Sort view content panel',
}

export const SortCommand = () => {
  return (
    <MenuButton
      icon={IconSet.SORT}
      text="Sort"
      tooltip={Tooltip.Filter}
      id="__sort-menu"
      menuID="__sort-options"
    >
      <SortMenuItems />
    </MenuButton>
  );
};

export const ViewCommand = () => {
  return (
    <MenuButton
      icon={IconSet.THUMB_BG}
      text="View"
      tooltip={Tooltip.View}
      id="__layout-menu"
      menuID="__layout-options"
    >
      <LayoutMenuItems />

      <MenuDivider />

      <ThumbnailSizeSliderMenuItem />
      <br />
      <ThumbnailRadiusSliderMenuItem />
      <br />
      <ThumbnailPaddingSizeSliderMenuItem />
    </MenuButton>
  );
};

const sortMenuData: Array<{
  prop: OrderBy<FileDTO>;
  icon: JSX.Element;
  text: string;
  hideDirection?: boolean;
}> = [
  // { prop: 'tags', icon: IconSet.TAG, text: 'Tag' },
  { prop: 'name', icon: IconSet.FILTER_NAME_UP, text: 'Name' },
  { prop: 'absolutePath', icon: IconSet.FOLDER_OPEN, text: 'Path' },
  { prop: 'tagCount', icon: IconSet.TAG, text: 'Tag count' },
  { prop: 'extension', icon: IconSet.FILTER_FILE_TYPE, text: 'File type' },
  { prop: 'size', icon: IconSet.FILTER_FILTER_DOWN, text: 'File size' },
  { prop: 'dateAdded', icon: IconSet.FILTER_DATE, text: 'Date added' },
  { prop: 'dateModified', icon: IconSet.FILTER_DATE, text: 'Date modified in app' },
  { prop: 'dateModifiedOS', icon: IconSet.FILTER_DATE, text: 'Date modified' },
  { prop: 'dateCreated', icon: IconSet.FILTER_DATE, text: 'Date created' },
  { prop: 'random', icon: IconSet.RELOAD_COMPACT, text: 'Random', hideDirection: true },
];

const sortExtraPropertyData: {
  prop: OrderBy<FileDTO>;
  icon: JSX.Element;
  text: string;
  hideDirection?: boolean;
} = { prop: 'extraProperties', icon: IconSet.META_INFO, text: 'Extra Property' };

export function isGroupOrderActive(
  searchRootGroup: ClientSearchGroup,
  orderBy: OrderBy<FileDTO>,
  orderByExtraProperty: string,
  isQueryView: boolean,
  getExtraProperty: (id: string) => ClientExtraProperty | undefined,
): boolean {
  if (!isQueryView || orderBy !== 'extraProperties' || !orderByExtraProperty) {
    return false;
  }

  const criteria: ClientFileSearchCriteria[] = [];
  const collectCriteria = (group: ClientSearchGroup) => {
    for (const child of group.children) {
      if (isClientSearchGroup(child)) {
        collectCriteria(child);
      } else {
        criteria.push(child);
      }
    }
  };
  collectCriteria(searchRootGroup);

  const criterion = criteria.length === 1 ? criteria[0] : undefined;
  if (
    !(criterion instanceof ClientExtraPropertySearchCriteria) ||
    criterion.key !== 'extraProperties' ||
    criterion.operator !== 'existsInFile' ||
    criterion.value[0] !== orderByExtraProperty
  ) {
    return false;
  }

  const extraProperty = getExtraProperty(orderByExtraProperty);
  return (
    extraProperty !== undefined &&
    extraProperty.isGroup &&
    extraProperty.type === ExtraPropertyType.number
  );
}

export const SortMenuItems = observer(() => {
  const { fileStore, extraPropertyStore, uiStore } = useStore();
  const {
    orderDirection: fileOrder,
    orderBy,
    orderByExtraProperty,
    orderFilesBy,
    orderFilesByExtraProperty,
    switchOrderDirection,
  } = fileStore;
  const orderIcon = fileOrder === OrderDirection.Desc ? IconSet.ARROW_DOWN : IconSet.ARROW_UP;
  const showReverseGroupOrder = isGroupOrderActive(
    uiStore.searchRootGroup,
    orderBy,
    orderByExtraProperty,
    fileStore.showsQueryContent,
    (id) => extraPropertyStore.get(id),
  );

  const counter = useComputed(() => {
    const extraProperty = extraPropertyStore.get(fileStore.orderByExtraProperty);
    const counter = new Map<ClientExtraProperty, [number, number | undefined]>();
    if (extraProperty) {
      counter.set(extraProperty, [1, 0]);
    }
    return counter;
  });

  return (
    <>
      <MenuCheckboxItem
        text="Use natural ordering"
        checked={fileStore.isNaturalOrderingEnabled}
        onClick={fileStore.toggleNaturalOrdering}
      />
      <MenuRadioGroup>
        {[
          ...sortMenuData.map(({ prop, icon, text, hideDirection }) => (
            <MenuRadioItem
              key={prop}
              icon={icon}
              text={text}
              checked={orderBy === prop}
              accelerator={orderBy === prop && !hideDirection ? orderIcon : undefined}
              onClick={() => (orderBy === prop ? switchOrderDirection() : orderFilesBy(prop))}
            />
          )),
          <MenuSubItem
            key={sortExtraPropertyData.prop}
            icon={sortExtraPropertyData.icon}
            text={sortExtraPropertyData.text}
            checked={orderBy === sortExtraPropertyData.prop}
            accelerator={
              orderBy === sortExtraPropertyData.prop && !sortExtraPropertyData.hideDirection ? (
                orderIcon
              ) : (
                <></>
              )
            }
          >
            <ExtraPropertySelector
              counter={counter}
              onSelect={(extraProperty: ClientExtraProperty) =>
                orderByExtraProperty === extraProperty.id
                  ? switchOrderDirection()
                  : orderFilesByExtraProperty(extraProperty)
              }
            />
          </MenuSubItem>,
        ]}
      </MenuRadioGroup>
      {showReverseGroupOrder ? (
        <>
          <MenuDivider />
          <MenuItem
            icon={IconSet.SORT_ALT}
            text="Reverse file group order"
            onClick={() => switchOrderDirection()}
          />
        </>
      ) : null}
    </>
  );
});

// Min and max must match with uiStore min and max thumnail size
const thumbnailSizeOptions = [
  { value: 128 },
  { value: 208, label: 'Small' },
  { value: 288 },
  { value: 368, label: 'Medium' },
  { value: 448 },
  { value: 528, label: 'Large' },
  { value: 608 },
];

const thumbnailRadiusOptions = [
  { value: 0, label: '0%' },
  { value: 1 },
  { value: 2 },
  { value: 3 },
  { value: 4 },
  { value: 5 },
  { value: 6 },
  { value: 7 },
  { value: 8 },
  { value: 9 },
  { value: 10, label: '10%' },
  { value: 11 },
  { value: 12 },
  { value: 13 },
  { value: 14 },
  { value: 15 },
  { value: 16 },
  { value: 17 },
  { value: 18 },
  { value: 19 },
  { value: 20, label: '20%' },
  { value: 21 },
  { value: 22 },
  { value: 23 },
  { value: 24 },
  { value: 25 },
  { value: 26 },
  { value: 27 },
  { value: 28 },
  { value: 29 },
  { value: 30, label: '30%' },
  { value: 31 },
  { value: 32 },
  { value: 33 },
  { value: 34 },
  { value: 35 },
  { value: 36 },
  { value: 37 },
  { value: 38 },
  { value: 39 },
  { value: 40, label: '40%' },
  { value: 41 },
  { value: 42 },
  { value: 43 },
  { value: 44 },
  { value: 45 },
  { value: 46 },
  { value: 47 },
  { value: 48 },
  { value: 49 },
  { value: 50, label: '50%' },
];

const thumbnailPaddingSizeOptions = [
  { value: 0, label: '0' },
  { value: 1 },
  { value: 2 },
  { value: 3 },
  { value: 4 },
  { value: 5 },
  { value: 6 },
  { value: 7 },
  { value: 8 },
  { value: 9 },
  { value: 10, label: '10' },
  { value: 11 },
  { value: 12 },
  { value: 13 },
  { value: 14 },
  { value: 15 },
  { value: 16 },
  { value: 17 },
  { value: 18 },
  { value: 19 },
  { value: 20, label: '20' },
  { value: 21 },
  { value: 22 },
  { value: 23 },
  { value: 24 },
  { value: 25 },
  { value: 26 },
  { value: 27 },
  { value: 28 },
  { value: 29 },
  { value: 30, label: '30' },
];

export const LayoutMenuItems = observer(() => {
  const { uiStore } = useStore();
  return (
    <MenuRadioGroup>
      <MenuRadioItem
        icon={IconSet.VIEW_LIST}
        onClick={uiStore.setMethodList}
        checked={uiStore.isList}
        text="List"
        accelerator={<KeyCombo combo={uiStore.hotkeyMap.viewList} />}
      />
      <MenuRadioItem
        icon={IconSet.VIEW_GRID}
        onClick={uiStore.setMethodGrid}
        checked={uiStore.isGrid}
        text="Grid"
        accelerator={<KeyCombo combo={uiStore.hotkeyMap.viewGrid} />}
      />
      <MenuRadioItem
        icon={IconSet.VIEW_MASONRY_V}
        onClick={uiStore.setMethodMasonryVertical}
        checked={uiStore.isMasonryVertical}
        // TODO: "masonry" might not ring a bell to some people. Suggestions for a better name? "Flow", "Stream"?
        text="Vertical Masonry"
        accelerator={<KeyCombo combo={uiStore.hotkeyMap.viewMasonryVertical} />}
      />
      <MenuRadioItem
        icon={IconSet.VIEW_MASONRY_H}
        onClick={uiStore.setMethodMasonryHorizontal}
        checked={uiStore.isMasonryHorizontal}
        text="Horizontal Masonry"
        accelerator={<KeyCombo combo={uiStore.hotkeyMap.viewMasonryHorizontal} />}
      />
    </MenuRadioGroup>
  );
});

export const ThumbnailSizeSliderMenuItem = observer(() => {
  const { uiStore } = useStore();
  return (
    <MenuSliderItem
      value={getThumbnailSize(uiStore.thumbnailSize)}
      label="Thumbnail size"
      onChange={uiStore.setThumbnailSize}
      id="thumbnail-sizes"
      options={thumbnailSizeOptions}
      min={thumbnailSizeOptions[0].value}
      max={thumbnailSizeOptions[thumbnailSizeOptions.length - 1].value}
      step={20}
    />
  );
});

export const ThumbnailRadiusSliderMenuItem = observer(() => {
  const { uiStore } = useStore();
  return (
    <MenuSliderItem
      value={uiStore.thumbnailRadius}
      label="Thumbnail Corner Radius"
      onChange={uiStore.setThumbnailRadius}
      id="thumbnail-padding-sizes"
      options={thumbnailRadiusOptions}
      min={thumbnailRadiusOptions[0].value}
      max={thumbnailRadiusOptions[thumbnailRadiusOptions.length - 1].value}
      step={1}
    />
  );
});

export const ThumbnailPaddingSizeSliderMenuItem = observer(() => {
  const { uiStore } = useStore();
  return (
    <MenuSliderItem
      value={uiStore.masonryItemPadding}
      label="Thumbnail padding size"
      onChange={uiStore.setMasonryItemPadding}
      id="thumbnail-padding-sizes"
      options={thumbnailPaddingSizeOptions}
      min={thumbnailPaddingSizeOptions[0].value}
      max={thumbnailPaddingSizeOptions[thumbnailPaddingSizeOptions.length - 1].value}
      step={1}
    />
  );
});
