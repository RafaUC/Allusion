import { observer } from 'mobx-react-lite';
import React, { useCallback, useEffect, useState } from 'react';

import { IconSet, Toggle } from 'widgets';
import { ContextMenuLayer } from 'widgets/menus';
import { Toolbar, ToolbarButton } from 'widgets/toolbar';
import ContentView from './containers/ContentView';
import ErrorBoundary from './containers/ErrorBoundary';
import { useStore } from './contexts/StoreContext';
import { useWorkerListener } from './image/ThumbnailGeneration';

const PreviewApp = observer(() => {
  const { uiStore, fileStore, layoutStore } = useStore();

  // Listen to responses of Web Workers
  useWorkerListener();

  useEffect(() => uiStore.enableSlideMode(), [uiStore]);

  const handleLeftButton = useCallback(
    () => uiStore.setFirstItem(Math.max(0, uiStore.firstItemIndex - 1)),
    [uiStore],
  );

  const handleRightButton = useCallback(
    () => uiStore.setFirstItem(Math.min(uiStore.firstItemIndex + 1, fileStore.fileList.length - 1)),
    [fileStore.fileList.length, uiStore],
  );

  // disable fade-in on initalization (when file list changes)
  const [isInitializing, setIsInitializing] = useState(true);
  useEffect(() => {
    setIsInitializing(true);
    setTimeout(() => setIsInitializing(false), 1000);
  }, [fileStore.fileListLastRefetch]);

  return (
    <div
      id="preview"
      className={`${uiStore.theme} scrollbar-classic ${
        isInitializing ? 'preview-window-initializing' : ''
      }`}
    >
      <ErrorBoundary>
        <Toolbar
          id="toolbar"
          label="Preview Command Bar"
          controls="content-view"
          isCompact
          showAlignToggle={false}
        >
          <ToolbarButton
            icon={IconSet.ARROW_LEFT}
            text="Previous Image"
            onClick={handleLeftButton}
            disabled={uiStore.firstItemIndex === 0}
          />
          <ToolbarButton
            icon={IconSet.ARROW_RIGHT}
            text="Next Image"
            onClick={handleRightButton}
            disabled={uiStore.firstItemIndex === fileStore.fileList.length - 1}
          />
          <Toggle onChange={uiStore.toggleSlideMode} checked={!uiStore.isSlideMode}>
            Full size
          </Toggle>

          <div className="spacer" />

          <ToolbarButton
            icon={IconSet.INFO}
            onClick={layoutStore.toggleInspector}
            checked={layoutStore.isPanelOpen('inspector')}
            text="Toggle the inspector panel"
            tooltip="Toggle the inspector panel"
          />
        </Toolbar>

        <ContextMenuLayer>
          <ContentView />
        </ContextMenuLayer>
      </ErrorBoundary>
    </div>
  );
});

PreviewApp.displayName = 'PreviewApp';

export default PreviewApp;
