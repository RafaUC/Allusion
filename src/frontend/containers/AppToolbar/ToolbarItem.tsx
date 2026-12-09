import React from 'react';
import { IconSet } from 'widgets';
import { cx } from 'widgets/utility';

import type { ToolbarItemId } from '../../layout/toolbarLayout';

export interface ToolbarItemProps {
  id: ToolbarItemId;
  children: React.ReactNode;
  /** Enables the drag handle and local reordering for this item. */
  isEditing: boolean;
  /** Lets the searchbar absorb the free space between the two toolbar sides. */
  isGrowable?: boolean;
  isDragging?: boolean;
  /** Side of this item where the dragged item would be inserted. */
  dropSide?: 'before' | 'after' | null;
  onDragStartItem: (id: ToolbarItemId) => void;
  onDragOverItem: (id: ToolbarItemId, side: 'before' | 'after') => void;
  onDropItem: (id: ToolbarItemId) => void;
  onDragEndItem: () => void;
}

/**
 * Wraps one toolbar item. Outside edit mode it is a transparent flex wrapper;
 * in edit mode it becomes a local drag-and-drop target with a grip and a drop
 * indicator. Item content stops receiving pointer events while editing so a
 * click or drag cannot trigger the wrapped command.
 */
export const ToolbarItem = ({
  id,
  children,
  isEditing,
  isGrowable = false,
  isDragging = false,
  dropSide = null,
  onDragStartItem,
  onDragOverItem,
  onDropItem,
  onDragEndItem,
}: ToolbarItemProps) => {
  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
    onDragStartItem(id);
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isEditing) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    onDragOverItem(id, event.clientX < rect.left + rect.width / 2 ? 'before' : 'after');
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isEditing) {
      return;
    }
    event.preventDefault();
    onDropItem(id);
  };

  return (
    <div
      className={cx(
        'toolbar-item',
        isGrowable && 'is-growable',
        isEditing && 'is-editing',
        isDragging && 'is-dragging',
        dropSide === 'before' && 'is-drop-before',
        dropSide === 'after' && 'is-drop-after',
      )}
      data-toolbar-item-id={id}
      draggable={isEditing}
      onDragStart={isEditing ? handleDragStart : undefined}
      onDragOver={isEditing ? handleDragOver : undefined}
      onDrop={isEditing ? handleDrop : undefined}
      onDragEnd={isEditing ? onDragEndItem : undefined}
    >
      {isEditing && (
        <span className="toolbar-item-grip" aria-hidden>
          {IconSet.MENU_HAMBURGER}
        </span>
      )}
      <div className="toolbar-item-content">{children}</div>
    </div>
  );
};
