import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';

import { IconSet } from 'widgets/icons';
import { usePopover } from 'widgets/popovers/usePopover';
import { ExtraPropertySelector } from '../../../components/ExtraPropertySelector';
import { ExtraPropertyContextMenu } from '../../../components/FileExtraPropertiesEditor';
import { useStore } from '../../../contexts/StoreContext';
import type { ClientExtraProperty } from '../../../entities/ExtraProperty';

interface GroupSelectorProps {
  activeGroupName?: string;
  onSelect: (group: ClientExtraProperty) => void;
}

/**
 * Toolbar trigger that opens the group-only Extra Property selector in a
 * popover hosted beside the button, matching how the Extra Properties panel
 * toolbar hosts the same selector. Keeping the popover in the panel's own
 * document also keeps it inside the active theme scope.
 */
const GroupSelector = ({ activeGroupName, onSelect }: GroupSelectorProps) => {
  const { uiStore } = useStore();
  const [isOpen, setIsOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string>();
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef(false);
  const { style, reference, floating, update } = usePopover(
    'bottom-start',
    ['top-start', 'right-start', 'left-start'],
    'fixed',
  );

  const setTriggerRef = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      reference(node);
    },
    [reference],
  );

  useLayoutEffect(() => {
    if (isOpen) {
      update();
    }
  }, [isOpen, update]);

  // Return focus only after the popover has unmounted so the selector input
  // cannot steal focus back during its own close handling.
  useLayoutEffect(() => {
    if (!isOpen && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [isOpen]);

  const close = useCallback((restoreFocus: boolean) => {
    restoreFocusRef.current = restoreFocus;
    setIsOpen(false);
  }, []);

  const handleSelect = useCallback(
    (group: ClientExtraProperty) => {
      onSelect(group);
      close(true);
    },
    [onSelect, close],
  );

  const handleRemoveGroup = useCallback(
    (group: ClientExtraProperty) => {
      const files = Array.from(uiStore.fileSelection);
      if (files.length === 0) {
        const focusedFile = uiStore.focusedFile;
        if (focusedFile !== undefined) {
          uiStore.openExtraPropertyUnassign([focusedFile], group);
        }
        return;
      }
      uiStore.openExtraPropertyUnassign(files, group);
    },
    [uiStore],
  );

  const handleRenameGroup = useCallback((group: ClientExtraProperty) => {
    setEditingGroupId(group.id);
  }, []);

  const handleFinishRenameGroup = useCallback(() => {
    setEditingGroupId(undefined);
  }, []);

  const handleDeleteGroup = useCallback(
    (group: ClientExtraProperty) => {
      uiStore.openExtraPropertyRemoval(group);
    },
    [uiStore],
  );

  const handleContextMenu = ExtraPropertyContextMenu({
    parentPopoverId: popoverId,
    onDeleteExtraProperty: handleDeleteGroup,
    onRemoveExtraProperty: handleRemoveGroup,
    onRenameExtraProperty: handleRenameGroup,
  });

  const handleTriggerClick = useCallback(() => {
    if (isOpen) {
      close(true);
    } else {
      restoreFocusRef.current = false;
      setIsOpen(true);
    }
  }, [isOpen, close]);

  const handleTriggerMouseDown = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      // Keep focus in the selector input until the click toggles the popover.
      if (isOpen) {
        event.preventDefault();
      }
    },
    [isOpen],
  );

  const handleBlur = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (
        related === null ||
        (!event.currentTarget.contains(related) &&
          related.closest('[data-contextmenu="true"]') === null)
      ) {
        close(false);
      }
    },
    [close],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    },
    [close],
  );

  const label = activeGroupName ?? 'Select group';
  const triggerTitle = activeGroupName
    ? `Select group (active: ${activeGroupName})`
    : 'Select group';

  return (
    <>
      <button
        ref={setTriggerRef}
        type="button"
        className="groups-panel-selector"
        aria-haspopup="grid"
        aria-expanded={isOpen}
        aria-controls={isOpen ? popoverId : undefined}
        aria-label={activeGroupName ? `Active group: ${activeGroupName}` : 'Select active group'}
        data-tooltip={triggerTitle}
        onClick={handleTriggerClick}
        onMouseDown={handleTriggerMouseDown}
      >
        {IconSet.FILE_GROUP}
        <span className="groups-panel-selector-label">{label}</span>
        {IconSet.ARROW_DOWN}
      </button>
      {isOpen && (
        <div
          id={popoverId}
          ref={floating}
          className="groups-panel-selector-popover"
          data-popover
          data-open={isOpen}
          tabIndex={-1}
          style={{ ...style, width: 'max-content' }}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
        >
          <ExtraPropertySelector
            groupOnly
            onSelect={handleSelect}
            onContextMenu={handleContextMenu}
            editingExtraPropertyId={editingGroupId}
            onRenameExtraProperty={(group, name) => group.rename(name)}
            onFinishRenameExtraProperty={handleFinishRenameGroup}
          />
        </div>
      )}
    </>
  );
};

export default GroupSelector;
