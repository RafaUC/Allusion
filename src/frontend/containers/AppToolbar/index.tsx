import { observer } from 'mobx-react-lite';
import React, { useCallback, useEffect, useMemo, useState } from 'react';

import { IconSet } from 'widgets';
import { Toolbar, ToolbarButton } from 'widgets/toolbar';
import { useStore } from '../../contexts/StoreContext';
import { ContentFilters } from './ContentFilters';
import { SortCommand, ViewCommand } from './Menus';
import { FileSelectionCommand, RemoveFilesPopover, SlideModeCommand } from './PrimaryCommands';
import Searchbar from './Searchbar';
import SecondaryCommands from './SecondaryCommands';
import { ToolbarItem } from './ToolbarItem';
import {
  isGrowableToolbarItem,
  sanitizeToolbarOrder,
  type ToolbarItemId,
} from '../../layout/toolbarLayout';
import {
  FileExifEditorButton,
  FileExtraPropertiesEditorButton,
  FileTagEditorButton,
  InspectorButton,
  OutlinerPanelButton,
} from './ToolbarButtons';

interface DropTarget {
  id: ToolbarItemId;
  side: 'before' | 'after';
}

/**
 * The top-level app toolbar.
 *
 * In its normal mode the items are rendered from a persisted order. The "More"
 * menu can switch the toolbar into a local edit mode in which every item can be
 * dragged to a new position; leaving that mode removes the drag handlers and
 * restores normal clicks.
 */
const AppToolbar = observer(() => {
  const { uiStore, fileStore, layoutStore } = useStore();
  const [isEditing, setIsEditing] = useState(false);
  const [draggedId, setDraggedId] = useState<ToolbarItemId | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const order = useMemo(
    () => sanitizeToolbarOrder(layoutStore.toolbarOrder),
    [layoutStore.toolbarOrder],
  );

  const resetDrag = useCallback(() => {
    setDraggedId(null);
    setDropTarget(null);
  }, []);

  const toggleEditing = useCallback(() => {
    setIsEditing((editing) => !editing);
    resetDrag();
  }, [resetDrag]);

  // Escape leaves edit mode without changing the order.
  useEffect(() => {
    if (!isEditing) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsEditing(false);
        resetDrag();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEditing, resetDrag]);

  const handleDragStartItem = useCallback((id: ToolbarItemId) => {
    setDraggedId(id);
    setDropTarget(null);
  }, []);

  const handleDragOverItem = useCallback(
    (id: ToolbarItemId, side: 'before' | 'after') => {
      if (id === draggedId) {
        return;
      }
      setDropTarget((current) =>
        current?.id === id && current.side === side ? current : { id, side },
      );
    },
    [draggedId],
  );

  const handleDropItem = useCallback(
    (targetId: ToolbarItemId) => {
      if (!draggedId || draggedId === targetId) {
        resetDrag();
        return;
      }
      const side = dropTarget?.id === targetId ? dropTarget.side : 'before';
      const next = order.filter((id) => id !== draggedId);
      const targetIndex = next.indexOf(targetId);
      next.splice(side === 'before' ? targetIndex : targetIndex + 1, 0, draggedId);
      layoutStore.setToolbarOrder(next);
      resetDrag();
    },
    [draggedId, dropTarget, order, resetDrag, layoutStore],
  );

  const renderItem = (id: ToolbarItemId): React.ReactNode => {
    switch (id) {
      case 'panel-locations':
        return <OutlinerPanelButton panelId="locations" />;
      case 'panel-tags':
        return <OutlinerPanelButton panelId="tags" />;
      case 'panel-saved-searches':
        return <OutlinerPanelButton panelId="saved-searches" />;
      case 'panel-file-tags':
        return <FileTagEditorButton />;
      case 'panel-extra-properties':
        return <FileExtraPropertiesEditorButton />;
      case 'panel-file-info':
        return <FileExifEditorButton />;
      case 'panel-inspector':
        return <InspectorButton />;
      case 'searchbar':
        return <Searchbar />;
      case 'selection':
        return <FileSelectionCommand />;
      case 'remove-files':
        return fileStore.showsMissingContent ? <RemoveFilesPopover /> : null;
      case 'sort':
        return <SortCommand />;
      case 'view':
        return <ViewCommand />;
      case 'content-filters':
        return <ContentFilters />;
      case 'more':
        return (
          <SecondaryCommands isToolbarEditing={isEditing} onToggleToolbarEditing={toggleEditing} />
        );
    }
  };

  if (uiStore.isSlideMode) {
    return (
      <Toolbar id="toolbar" label="App Toolbar" controls="layout-container" isCompact>
        <SlideModeCommand />
        <SecondaryCommands />
      </Toolbar>
    );
  }

  return (
    <Toolbar id="toolbar" label="App Toolbar" controls="layout-container" isCompact>
      {order.map((id) => {
        if (!layoutStore.isToolbarItemVisible(id)) {
          return null;
        }
        const content = renderItem(id);
        if (content === null) {
          return null;
        }
        return (
          <ToolbarItem
            key={id}
            id={id}
            isEditing={isEditing}
            isGrowable={isGrowableToolbarItem(id)}
            isDragging={draggedId === id}
            dropSide={dropTarget?.id === id ? dropTarget.side : null}
            onDragStartItem={handleDragStartItem}
            onDragOverItem={handleDragOverItem}
            onDropItem={handleDropItem}
            onDragEndItem={resetDrag}
          >
            {content}
          </ToolbarItem>
        );
      })}
      {isEditing && (
        <ToolbarButton
          isCollapsible={false}
          icon={IconSet.SELECT_CHECKED}
          onClick={toggleEditing}
          text="Done"
          tooltip="Finish rearranging the toolbar"
        />
      )}
    </Toolbar>
  );
});

export default AppToolbar;
