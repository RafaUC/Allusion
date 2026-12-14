import React from 'react';

import { MultiSplitPaneProps } from 'widgets/MultiSplit/MultiSplitPane';
import { useStore } from '../../../contexts/StoreContext';
import { useAction } from '../../../hooks/mobx';
import { comboMatches, getKeyCombo, parseKeyCombo } from '../../../hotkeyParser';
import TagsTree from './TagsTree';
import { TagPropertiesEditor } from './TagPropertiesEditor';
import { TagsMoveTo } from './TagsMoveTo';
import { TagMerge } from './TagMerge';
import TagPaletteEditor from './TagPaletteEditor';

const TagsPanel = (props: Partial<MultiSplitPaneProps>) => {
  const { uiStore } = useStore();

  const handleShortcuts = useAction((e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).matches('input')) {
      return;
    }
    const combo = getKeyCombo(e.nativeEvent);
    const matches = (c: string): boolean => {
      return comboMatches(combo, parseKeyCombo(c));
    };
    const { hotkeyMap } = uiStore;
    if (matches(hotkeyMap.selectAll)) {
      uiStore.selectAllTags();
    } else if (matches(hotkeyMap.deselectAll)) {
      uiStore.clearTagSelection();
    }
  });

  return (
    <>
      <TagsTree onKeyDown={handleShortcuts} {...props} />
      <TagPropertiesEditor />
      <TagMerge />
      <TagsMoveTo />
      <TagPaletteEditor />
    </>
  );
};

export default TagsPanel;
