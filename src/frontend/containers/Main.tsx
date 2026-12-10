import { action, observable } from 'mobx';
import { observer } from 'mobx-react-lite';
import React, { useEffect, useRef } from 'react';

import { ContextMenuLayer } from 'widgets/menus';
import { useStore } from '../contexts/StoreContext';
import { DnDAttribute, TagDnDProvider } from '../contexts/TagDnDContext';
import { useAction } from '../hooks/mobx';
import { comboMatches, getKeyCombo, parseKeyCombo } from '../hotkeyParser';
import AppToolbar from './AppToolbar';
import DockWorkspace from './DockWorkspace';

const Main = () => {
  const { uiStore } = useStore();
  const data = useRef(observable({ source: undefined, target: undefined }));

  useEffect(() => {
    const handleDragEnd = action((event: DragEvent) => {
      data.current.source = undefined;
      if (event.target instanceof HTMLElement) {
        event.target.dataset[DnDAttribute.Source] = 'false';
      }
    });

    const handleDrop = action((event: DragEvent) => {
      data.current.target = undefined;
      if (event.target instanceof HTMLElement) {
        event.target.dataset[DnDAttribute.Target] = 'false';
      }
    });

    window.addEventListener('dragend', handleDragEnd, true);
    window.addEventListener('drop', handleDrop, true);

    return () => {
      window.removeEventListener('dragend', handleDragEnd);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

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
      uiStore.selectAllFiles();
    } else if (matches(hotkeyMap.deselectAll)) {
      uiStore.clearFileSelection();
    } else if (matches(hotkeyMap.deleteSelection)) {
      uiStore.openMoveFilesToTrash();
    }
  });

  return (
    <ContextMenuLayer>
      <TagDnDProvider value={data.current}>
        <div className="app-workspace">
          <div onKeyDown={handleShortcuts}>
            <AppToolbar />
          </div>
          <div id="dock-workspace" className="dock-workspace" onKeyDown={handleShortcuts}>
            <DockWorkspace />
          </div>
        </div>
      </TagDnDProvider>
    </ContextMenuLayer>
  );
};

export default observer(Main);
