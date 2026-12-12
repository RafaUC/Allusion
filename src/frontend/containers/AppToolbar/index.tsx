import { observer } from 'mobx-react-lite';
import React, { useCallback, useEffect, useState } from 'react';

import { generateId } from 'src/api/id';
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
  isToolbarSeparatorId,
  PANEL_TOGGLE_TOOLBAR_ITEMS,
  sanitizeToolbarOrder,
  type ToolbarItemId,
  type ToolbarOrderItemId,
} from './toolbarLayout';
import {
  FileExifEditorButton,
  FileExtraPropertiesEditorButton,
  FileTagEditorButton,
  InspectorButton,
  OutlinerPanelButton,
} from './ToolbarButtons';

interface DropTarget {
  id: ToolbarOrderItemId;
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
  const [draggedId, setDraggedId] = useState<ToolbarOrderItemId | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const order = sanitizeToolbarOrder(layoutStore.toolbarOrder);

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

  const handleDragStartItem = useCallback((id: ToolbarOrderItemId) => {
    setDraggedId(id);
    setDropTarget(null);
  }, []);

  const handleDragOverItem = useCallback(
    (id: ToolbarOrderItemId, side: 'before' | 'after') => {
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
    (targetId: ToolbarOrderItemId) => {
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

  const addSeparator = useCallback(() => {
    const next = [...order];
    const moreIndex = next.indexOf('more');
    next.splice(moreIndex < 0 ? next.length : moreIndex, 0, `separator-${generateId()}`);
    layoutStore.setToolbarOrder(next);
  }, [layoutStore, order]);

  const renderItem = (id: ToolbarItemId): React.ReactNode => {
    // Uniform presence toggles are data-driven; dedicated commands stay below.
    const panelId = PANEL_TOGGLE_TOOLBAR_ITEMS[id];
    if (panelId) {
      return <OutlinerPanelButton panelId={panelId} />;
    }
    switch (id) {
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
      <Toolbar
        id="toolbar"
        label="App Toolbar"
        controls="layout-container"
        isCompact
        showAlignToggle={false}
      >
        <SlideModeCommand />
        <SecondaryCommands />
      </Toolbar>
    );
  }

  return (
    <Toolbar
      id="toolbar"
      label="App Toolbar"
      controls="layout-container"
      isCompact
      showAlignToggle={false}
    >
      {order.map((id) => {
        const isSeparator = isToolbarSeparatorId(id);
        if (!isSeparator && !layoutStore.isToolbarItemVisible(id)) {
          return null;
        }
        const content = isSeparator ? (
          <span className="toolbar-separator" aria-hidden />
        ) : (
          renderItem(id)
        );
        if (content === null) {
          return null;
        }
        return (
          <ToolbarItem
            key={id}
            id={id}
            isEditing={isEditing}
            isGrowable={!isSeparator && isGrowableToolbarItem(id)}
            isSeparator={isSeparator}
            onRemove={
              isSeparator
                ? () => layoutStore.setToolbarOrder(order.filter((item) => item !== id))
                : undefined
            }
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
          icon={IconSet.PLUS}
          onClick={addSeparator}
          text="Add separator"
          tooltip="Add separator"
        />
      )}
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
