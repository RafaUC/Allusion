import { webUtils } from 'electron';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FixedSizeList,
  ListChildComponentProps,
  ListOnItemsRenderedProps,
  ListOnScrollProps,
} from 'react-window';

import type { FileDTO } from 'src/api/file';
import type { ID } from 'src/api/id';
import { Menu, MenuItem, useContextMenu } from 'widgets/menus';
import { IconSet } from 'widgets/icons';
import GroupFileThumbnail from '../../../components/GroupFileThumbnail';
import {
  formatGroupFileRank,
  getGroupDropPosition,
  getGroupFileRank,
  getDroppedFilePaths,
  getGroupRowSelectionState,
  isGroupDropInsideList,
  matchesGroupDragPointer,
  type GroupDropPosition,
  type GroupPointerIdentity,
  GroupsPanelOrientation,
} from './groupPanelModel';

interface GroupPointerDrag extends GroupPointerIdentity {
  sourceFileId: ID;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  isDragging: boolean;
}

interface GroupDragPreview {
  fileId: ID;
  clientX: number;
  clientY: number;
}

export interface GroupListData {
  files: readonly FileDTO[];
  groupId: ID;
  orientation: GroupsPanelOrientation;
  thumbnailSize: number;
  activeFileId?: ID;
  selectedFileIds: ReadonlySet<ID>;
  focusedFileId?: ID;
  draggedFileId?: ID;
  dropTargetFileId?: ID;
  dropPosition?: GroupDropPosition;
  onRowFocus: (fileId: ID) => void;
  onMoveFocus: (index: number, delta: number) => void;
  onKeyboardReorder: (index: number, delta: number) => void;
  onRankEdit: (fileId: ID, input: string) => Promise<boolean>;
  onFileClick: (file: FileDTO) => void;
  onRemoveFile: (file: FileDTO) => void;
  onPointerDown: (event: React.PointerEvent<HTMLElement>, fileId: ID) => void;
}

interface GroupFileListProps {
  files: readonly FileDTO[];
  groupId: ID;
  orientation: GroupsPanelOrientation;
  thumbnailSize: number;
  itemSize: number;
  width: number;
  height: number;
  initialScrollOffset: number;
  activeFileId?: ID;
  selectedFileIds: ReadonlySet<ID>;
  listRef: React.RefObject<FixedSizeList<GroupListData>>;
  onScroll: (props: ListOnScrollProps) => void;
  onVisibleRange: (visibleStartIndex: number, visibleStopIndex: number) => void;
  onRankEdit: (fileId: ID, input: string) => Promise<boolean>;
  onFileClick: (file: FileDTO) => void;
  onRemoveFile: (file: FileDTO) => void;
  onReorder: (draggedFileId: ID, targetFileId: ID, position: GroupDropPosition) => void;
  onExternalDrop: (
    absolutePaths: readonly string[],
    targetFileId: ID | undefined,
    position: GroupDropPosition,
  ) => void;
}

export const getGroupItemKey = (index: number, data: GroupListData): string =>
  data.files[index]?.id ?? `missing-group-file-${index}`;

const GroupFileRow = ({ index, style, data }: ListChildComponentProps<GroupListData>) => {
  const file = data.files.at(index);
  const rowRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isEditingRank, setIsEditingRank] = useState(false);
  const [rankInput, setRankInput] = useState('');
  const [isInvalidRank, setIsInvalidRank] = useState(false);
  const showContextMenu = useContextMenu();

  const handleThumbnailContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (file === undefined) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      showContextMenu(
        event.clientX,
        event.clientY,
        <Menu>
          <MenuItem
            onClick={() => data.onRemoveFile(file)}
            text="Remove file from active group"
            icon={IconSet.CLOSE}
          />
        </Menu>,
      );
    },
    [data, file, showContextMenu],
  );

  useEffect(() => {
    if (!isEditingRank) {
      return;
    }
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isEditingRank]);

  const focusRow = useCallback(() => {
    requestAnimationFrame(() => rowRef.current?.focus({ preventScroll: true }));
  }, []);

  const beginRankEdit = useCallback(() => {
    if (file === undefined) {
      return;
    }
    const rank = getGroupFileRank(file, data.groupId);
    setRankInput(rank === undefined ? '' : String(rank));
    setIsInvalidRank(false);
    setIsEditingRank(true);
  }, [data.groupId, file]);

  const cancelRankEdit = useCallback(() => {
    setIsInvalidRank(false);
    setIsEditingRank(false);
    focusRow();
  }, [focusRow]);

  const commitRankEdit = useCallback(async () => {
    if (file === undefined) {
      return;
    }
    const accepted = await data.onRankEdit(file.id, rankInput);
    if (accepted) {
      setIsInvalidRank(false);
      setIsEditingRank(false);
      focusRow();
    } else {
      setIsInvalidRank(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [data, file, focusRow, rankInput]);

  if (file === undefined) {
    return null;
  }

  const rank = getGroupFileRank(file, data.groupId);
  const rankText = formatGroupFileRank(rank);
  const { isActive, isSelected } = getGroupRowSelectionState(
    file.id,
    data.activeFileId,
    data.selectedFileIds,
  );
  const dropPosition = data.dropTargetFileId === file.id ? data.dropPosition : undefined;

  const handleRowKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      beginRankEdit();
      return;
    }
    const delta =
      data.orientation === 'horizontal'
        ? event.key === 'ArrowLeft'
          ? -1
          : event.key === 'ArrowRight'
          ? 1
          : 0
        : event.key === 'ArrowUp'
        ? -1
        : event.key === 'ArrowDown'
        ? 1
        : 0;
    if (delta === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.altKey) {
      data.onKeyboardReorder(index, delta);
    } else {
      data.onMoveFocus(index, delta);
    }
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitRankEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelRankEdit();
    }
  };

  const rowClass = [
    'groups-panel-row',
    `groups-panel-row--${data.orientation}`,
    isSelected ? 'is-selected' : '',
    isActive ? 'is-active' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={rowRef}
      style={style}
      className={rowClass}
      role="option"
      aria-selected={isSelected}
      aria-current={isActive ? 'true' : undefined}
      tabIndex={data.focusedFileId === file.id ? 0 : -1}
      data-file-id={file.id}
      data-group-rank={rankText}
      data-dnd-source={data.draggedFileId === file.id ? 'true' : undefined}
      data-drop-position={dropPosition}
      onFocus={() => data.onRowFocus(file.id)}
      onKeyDown={handleRowKeyDown}
    >
      <div className="groups-panel-row-content">
        <div
          className="groups-panel-row-thumbnail"
          style={{ width: data.thumbnailSize, height: data.thumbnailSize }}
          draggable={false}
          title={`Open ${file.name} in Gallery. Drag to reorder.`}
          onDragStart={(event) => event.preventDefault()}
          onPointerDown={(event) => data.onPointerDown(event, file.id)}
          onContextMenu={handleThumbnailContextMenu}
          onClick={() => data.onFileClick(file)}
        >
          <GroupFileThumbnail file={file} />
        </div>
        <div className="groups-panel-row-meta">
          <span className="groups-panel-row-name" title={file.name}>
            {file.name}
          </span>
          {isEditingRank ? (
            <input
              ref={inputRef}
              type="text"
              inputMode="decimal"
              className="groups-panel-row-rank-input"
              value={rankInput}
              aria-label={`Rank for ${file.name}`}
              aria-invalid={isInvalidRank || undefined}
              onChange={(event) => {
                setRankInput(event.target.value);
                setIsInvalidRank(false);
              }}
              onKeyDown={handleInputKeyDown}
              onBlur={() => {
                setIsInvalidRank(false);
                setIsEditingRank(false);
              }}
            />
          ) : (
            <button
              type="button"
              className="groups-panel-row-rank"
              title="Edit group rank"
              aria-label={`Edit rank for ${file.name}: ${rankText}`}
              onClick={beginRankEdit}
            >
              {rankText}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const GroupFileList = ({
  files,
  groupId,
  orientation,
  thumbnailSize,
  itemSize,
  width,
  height,
  initialScrollOffset,
  activeFileId,
  selectedFileIds,
  listRef,
  onScroll,
  onVisibleRange,
  onRankEdit,
  onFileClick,
  onRemoveFile,
  onReorder,
  onExternalDrop,
}: GroupFileListProps) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const pendingFocusFileIdRef = useRef<ID | undefined>(undefined);
  const pointerDragRef = useRef<GroupPointerDrag>();
  const suppressClickAfterDragRef = useRef(false);
  const edgeScrollFrameRef = useRef<{ ownerWindow: Window; id: number }>();
  const [focusedFileId, setFocusedFileId] = useState<ID | undefined>(() => {
    if (activeFileId !== undefined && files.some((file) => file.id === activeFileId)) {
      return activeFileId;
    }
    return files[0]?.id;
  });
  const [dragState, setDragState] = useState<
    { sourceFileId: ID; targetFileId?: ID; position?: GroupDropPosition } | undefined
  >();
  const [dragPreview, setDragPreview] = useState<GroupDragPreview>();

  const getDropTargetAtPointer = useCallback(
    (pointer: Pick<GroupPointerDrag, 'clientX' | 'clientY'>, sourceFileId: ID) => {
      const outer = outerRef.current;
      if (outer === null) {
        return undefined;
      }
      const row = outer.ownerDocument
        .elementFromPoint(pointer.clientX, pointer.clientY)
        ?.closest<HTMLElement>('.groups-panel-row[data-file-id]');
      if (row === undefined || row === null || !outer.contains(row)) {
        return undefined;
      }
      const targetFileId = row.dataset.fileId as ID | undefined;
      if (targetFileId === undefined || targetFileId === sourceFileId) {
        return undefined;
      }
      return {
        targetFileId,
        position: getGroupDropPosition(orientation, pointer, row.getBoundingClientRect()),
      };
    },
    [orientation],
  );

  const updateDropTargetAtPointer = useCallback(
    (pointer: GroupPointerDrag) => {
      const target = getDropTargetAtPointer(pointer, pointer.sourceFileId);
      setDragState((previous) => {
        if (
          previous?.sourceFileId === pointer.sourceFileId &&
          previous.targetFileId === target?.targetFileId &&
          previous.position === target?.position
        ) {
          return previous;
        }
        return {
          sourceFileId: pointer.sourceFileId,
          targetFileId: target?.targetFileId,
          position: target?.position,
        };
      });
    },
    [getDropTargetAtPointer],
  );

  const startEdgeAutoScroll = useCallback(() => {
    if (edgeScrollFrameRef.current !== undefined) {
      return;
    }
    const outer = outerRef.current;
    const ownerWindow = outer?.ownerDocument.defaultView;
    if (outer === null || ownerWindow === null || ownerWindow === undefined) {
      return;
    }

    const scrollAtPointerEdge = () => {
      const pointer = pointerDragRef.current;
      const currentOuter = outerRef.current;
      if (pointer?.isDragging !== true || currentOuter === null) {
        edgeScrollFrameRef.current = undefined;
        return;
      }

      const rect = currentOuter.getBoundingClientRect();
      const isHorizontal = orientation === 'horizontal';
      const position = isHorizontal ? pointer.clientX - rect.left : pointer.clientY - rect.top;
      const extent = isHorizontal ? rect.width : rect.height;
      const isInsideCrossAxis = isHorizontal
        ? pointer.clientY >= rect.top && pointer.clientY <= rect.bottom
        : pointer.clientX >= rect.left && pointer.clientX <= rect.right;
      if (!isInsideCrossAxis || position < 0 || position > extent) {
        edgeScrollFrameRef.current = undefined;
        return;
      }
      const edgeSize = Math.min(48, extent / 3);
      let delta = 0;
      if (position < edgeSize) {
        delta = -Math.ceil(((edgeSize - position) / edgeSize) * 20);
      } else if (position > extent - edgeSize) {
        delta = Math.ceil(((position - (extent - edgeSize)) / edgeSize) * 20);
      }

      const currentOffset = isHorizontal ? currentOuter.scrollLeft : currentOuter.scrollTop;
      const maxOffset = Math.max(
        0,
        isHorizontal
          ? currentOuter.scrollWidth - currentOuter.clientWidth
          : currentOuter.scrollHeight - currentOuter.clientHeight,
      );
      const nextOffset = Math.min(maxOffset, Math.max(0, currentOffset + delta));
      if (delta === 0 || nextOffset === currentOffset) {
        edgeScrollFrameRef.current = undefined;
        return;
      }

      listRef.current?.scrollTo(nextOffset);
      updateDropTargetAtPointer(pointer);
      edgeScrollFrameRef.current = {
        ownerWindow,
        id: ownerWindow.requestAnimationFrame(scrollAtPointerEdge),
      };
    };

    edgeScrollFrameRef.current = {
      ownerWindow,
      id: ownerWindow.requestAnimationFrame(scrollAtPointerEdge),
    };
  }, [listRef, orientation, updateDropTargetAtPointer]);

  const stopEdgeAutoScroll = useCallback(() => {
    const frame = edgeScrollFrameRef.current;
    if (frame !== undefined) {
      frame.ownerWindow.cancelAnimationFrame(frame.id);
      edgeScrollFrameRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    const outer = outerRef.current;
    const ownerDocument = outer?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (ownerDocument === undefined || ownerWindow === null || ownerWindow === undefined) {
      return;
    }

    const isExternalFileDrag = (event: DragEvent): boolean => {
      const dataTransfer = event.dataTransfer;
      if (dataTransfer === null) {
        return false;
      }
      return (
        dataTransfer.types.includes('Files') ||
        dataTransfer.types.includes('text/uri-list') ||
        dataTransfer.files.length > 0
      );
    };

    const updateExternalDropTarget = (event: DragEvent): void => {
      const currentOuter = outerRef.current;
      if (currentOuter === null) {
        setDragState(undefined);
        return;
      }
      const row = ownerDocument
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.groups-panel-row[data-file-id]');
      if (row === null || row === undefined || !currentOuter.contains(row)) {
        setDragState(undefined);
        return;
      }
      const targetFileId = row.dataset.fileId as ID | undefined;
      if (targetFileId === undefined) {
        setDragState(undefined);
        return;
      }
      const position = getGroupDropPosition(orientation, event, row.getBoundingClientRect());
      setDragState((previous) => {
        if (previous?.targetFileId === targetFileId && previous.position === position) {
          return previous;
        }
        return {
          sourceFileId: '__external-gallery-file-drag__',
          targetFileId,
          position,
        };
      });
    };

    const handleDragEnter = (event: DragEvent) => {
      if (!isExternalFileDrag(event) || !isGroupDropInsideList(outerRef.current, event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = 'copy';
      }
      updateExternalDropTarget(event);
    };

    const handleDragOver = (event: DragEvent) => {
      if (!isExternalFileDrag(event) || !isGroupDropInsideList(outerRef.current, event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer !== null) {
        event.dataTransfer.dropEffect = 'copy';
      }
      updateExternalDropTarget(event);
    };

    const handleDragLeave = (event: DragEvent) => {
      const currentOuter = outerRef.current;
      if (currentOuter === null) {
        setDragState(undefined);
        return;
      }
      const rect = currentOuter.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        setDragState(undefined);
      }
    };

    const handleDrop = (event: DragEvent) => {
      if (!isExternalFileDrag(event) || !isGroupDropInsideList(outerRef.current, event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const currentOuter = outerRef.current;
      if (currentOuter === null) {
        setDragState(undefined);
        return;
      }
      const row = ownerDocument
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.groups-panel-row[data-file-id]');
      const targetFileId =
        row !== null && row !== undefined && currentOuter.contains(row)
          ? (row.dataset.fileId as ID | undefined)
          : undefined;
      const position =
        targetFileId !== undefined && row !== null && row !== undefined
          ? getGroupDropPosition(orientation, event, row.getBoundingClientRect())
          : 'after';
      const absolutePaths = getDroppedFilePaths(event.dataTransfer?.files, (file) =>
        webUtils.getPathForFile(file),
      );

      if (absolutePaths.length === 0) {
        const uriList = event.dataTransfer?.getData('text/uri-list') ?? '';
        for (const uri of uriList.split(/\r?\n/)) {
          const trimmedUri = uri.trim();
          if (trimmedUri.length === 0 || trimmedUri.startsWith('#')) {
            continue;
          }
          try {
            const parsed = new URL(trimmedUri);
            if (parsed.protocol === 'file:') {
              const absolutePath = decodeURIComponent(parsed.pathname).replace(/^\//, '');
              if (absolutePath.length > 0) {
                absolutePaths.push(absolutePath);
              }
            }
          } catch {
            if (trimmedUri.startsWith('file:///')) {
              const absolutePath = decodeURIComponent(trimmedUri.slice('file:///'.length));
              if (absolutePath.length > 0) {
                absolutePaths.push(absolutePath);
              }
            }
          }
        }
      }

      setDragState(undefined);
      onExternalDrop(absolutePaths, targetFileId, position);
    };

    ownerDocument.addEventListener('dragenter', handleDragEnter, true);
    ownerDocument.addEventListener('dragover', handleDragOver, true);
    ownerDocument.addEventListener('dragleave', handleDragLeave, true);
    ownerDocument.addEventListener('drop', handleDrop, true);
    return () => {
      ownerDocument.removeEventListener('dragenter', handleDragEnter, true);
      ownerDocument.removeEventListener('dragover', handleDragOver, true);
      ownerDocument.removeEventListener('dragleave', handleDragLeave, true);
      ownerDocument.removeEventListener('drop', handleDrop, true);
    };
  }, [onExternalDrop, orientation]);

  useEffect(() => {
    const outer = outerRef.current;
    const ownerWindow = outer?.ownerDocument.defaultView;
    if (outer === null || ownerWindow === null || ownerWindow === undefined) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      const currentOuter = outerRef.current;
      if (currentOuter === null) {
        return;
      }

      const isDragging = pointerDragRef.current?.isDragging === true;
      const isHorizontal = orientation === 'horizontal';
      if (!isDragging && !isHorizontal) {
        return;
      }
      if (!isDragging && !currentOuter.contains(event.target as Node)) {
        return;
      }

      const delta = isHorizontal ? event.deltaY || event.deltaX : event.deltaY;
      if (delta === 0) {
        return;
      }

      event.preventDefault();
      const scrollOffset = isHorizontal ? currentOuter.scrollLeft : currentOuter.scrollTop;
      listRef.current?.scrollTo(scrollOffset + delta);
      const pointer = pointerDragRef.current;
      if (pointer?.isDragging === true) {
        ownerWindow.requestAnimationFrame(() => {
          if (pointerDragRef.current === pointer) {
            updateDropTargetAtPointer(pointer);
          }
        });
      }
    };

    ownerWindow.addEventListener('wheel', handleWheel, { passive: false, capture: true });
    return () => ownerWindow.removeEventListener('wheel', handleWheel, true);
  }, [listRef, orientation, updateDropTargetAtPointer]);

  useEffect(() => {
    if (focusedFileId !== undefined && files.some((file) => file.id === focusedFileId)) {
      return;
    }
    const nextFocusedId =
      activeFileId !== undefined && files.some((file) => file.id === activeFileId)
        ? activeFileId
        : files[0]?.id;
    setFocusedFileId(nextFocusedId);
  }, [activeFileId, files, focusedFileId]);

  const focusRowById = useCallback(
    (fileId: ID) => {
      const index = files.findIndex((file) => file.id === fileId);
      if (index < 0) {
        return;
      }
      setFocusedFileId(fileId);
      listRef.current?.scrollToItem(index, 'center');
      requestAnimationFrame(() => {
        const rows = outerRef.current?.querySelectorAll<HTMLElement>('[data-file-id]');
        if (rows === undefined) {
          return;
        }
        for (const row of rows) {
          if (row.dataset.fileId === fileId) {
            row.focus({ preventScroll: true });
            break;
          }
        }
      });
    },
    [files, listRef],
  );

  const lastAppliedActiveFileIdRef = useRef<ID | undefined>(undefined);
  useEffect(() => {
    if (activeFileId === undefined) {
      lastAppliedActiveFileIdRef.current = undefined;
      return;
    }
    const index = files.findIndex((file) => file.id === activeFileId);
    if (index < 0 || lastAppliedActiveFileIdRef.current === activeFileId) {
      return;
    }
    lastAppliedActiveFileIdRef.current = activeFileId;
    setFocusedFileId(activeFileId);
    listRef.current?.scrollToItem(index, 'center');
  }, [activeFileId, files, listRef]);

  useEffect(() => {
    const pendingFileId = pendingFocusFileIdRef.current;
    if (pendingFileId === undefined || !files.some((file) => file.id === pendingFileId)) {
      return;
    }
    pendingFocusFileIdRef.current = undefined;
    focusRowById(pendingFileId);
  }, [files, focusRowById]);

  const handleFileClick = useCallback(
    (file: FileDTO) => {
      if (!suppressClickAfterDragRef.current) {
        onFileClick(file);
      }
    },
    [onFileClick],
  );

  const handleRowFocus = useCallback((fileId: ID) => {
    setFocusedFileId(fileId);
  }, []);

  const handleMoveFocus = useCallback(
    (index: number, delta: number) => {
      const nextIndex = Math.min(Math.max(index + delta, 0), files.length - 1);
      const nextFile = files.at(nextIndex);
      if (nextFile !== undefined) {
        focusRowById(nextFile.id);
      }
    },
    [files, focusRowById],
  );

  const handleKeyboardReorder = useCallback(
    (index: number, delta: number) => {
      const draggedFile = files.at(index);
      const targetFile = files.at(index + delta);
      if (draggedFile === undefined || targetFile === undefined) {
        return;
      }
      pendingFocusFileIdRef.current = draggedFile.id;
      setFocusedFileId(draggedFile.id);
      onReorder(draggedFile.id, targetFile.id, delta < 0 ? 'before' : 'after');
    },
    [files, onReorder],
  );

  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLElement>, fileId: ID) => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    pointerDragRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      sourceFileId: fileId,
      startX: event.clientX,
      startY: event.clientY,
      clientX: event.clientX,
      clientY: event.clientY,
      isDragging: false,
    };
  }, []);

  // Native HTML dragging suppresses wheel input in Chromium, so reorder with pointer events.
  useEffect(() => {
    const outer = outerRef.current;
    const ownerDocument = outer?.ownerDocument;
    const ownerWindow = ownerDocument?.defaultView;
    if (ownerDocument === undefined || ownerWindow === null || ownerWindow === undefined) {
      return;
    }

    const finishPointerDrag = (event: PointerEvent, shouldDrop: boolean) => {
      const pointer = pointerDragRef.current;
      if (pointer === undefined || !matchesGroupDragPointer(pointer, event)) {
        return;
      }
      pointer.clientX = event.clientX;
      pointer.clientY = event.clientY;
      pointerDragRef.current = undefined;
      stopEdgeAutoScroll();
      if (!pointer.isDragging) {
        return;
      }

      const target = shouldDrop ? getDropTargetAtPointer(pointer, pointer.sourceFileId) : undefined;
      setDragPreview(undefined);
      setDragState(undefined);
      suppressClickAfterDragRef.current = true;
      ownerWindow.setTimeout(() => {
        suppressClickAfterDragRef.current = false;
      }, 0);
      if (target !== undefined) {
        onReorder(pointer.sourceFileId, target.targetFileId, target.position);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const pointer = pointerDragRef.current;
      if (pointer === undefined || !matchesGroupDragPointer(pointer, event)) {
        return;
      }
      pointer.clientX = event.clientX;
      pointer.clientY = event.clientY;
      if (!pointer.isDragging) {
        if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) < 5) {
          return;
        }
        pointer.isDragging = true;
        suppressClickAfterDragRef.current = true;
        setDragState({ sourceFileId: pointer.sourceFileId });
      }

      setDragPreview({
        fileId: pointer.sourceFileId,
        clientX: pointer.clientX,
        clientY: pointer.clientY,
      });
      event.preventDefault();
      updateDropTargetAtPointer(pointer);
      startEdgeAutoScroll();
    };

    const cancelPointerDrag = () => {
      if (pointerDragRef.current === undefined) {
        return;
      }
      pointerDragRef.current = undefined;
      stopEdgeAutoScroll();
      suppressClickAfterDragRef.current = false;
      setDragPreview(undefined);
      setDragState(undefined);
    };
    const handlePointerUp = (event: PointerEvent) => finishPointerDrag(event, true);
    const handlePointerCancel = (event: PointerEvent) => finishPointerDrag(event, false);
    const handlePointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) {
        cancelPointerDrag();
      }
    };
    const handleWindowBlur = () => cancelPointerDrag();
    const handleVisibilityChange = () => {
      if (ownerDocument.visibilityState === 'hidden') {
        cancelPointerDrag();
      }
    };

    ownerWindow.addEventListener('pointermove', handlePointerMove, true);
    ownerWindow.addEventListener('pointerup', handlePointerUp, true);
    ownerWindow.addEventListener('pointercancel', handlePointerCancel, true);
    ownerWindow.addEventListener('blur', handleWindowBlur);
    ownerDocument.addEventListener('pointerout', handlePointerOut, true);
    ownerDocument.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      ownerWindow.removeEventListener('pointermove', handlePointerMove, true);
      ownerWindow.removeEventListener('pointerup', handlePointerUp, true);
      ownerWindow.removeEventListener('pointercancel', handlePointerCancel, true);
      ownerWindow.removeEventListener('blur', handleWindowBlur);
      ownerDocument.removeEventListener('pointerout', handlePointerOut, true);
      ownerDocument.removeEventListener('visibilitychange', handleVisibilityChange);
      stopEdgeAutoScroll();
      pointerDragRef.current = undefined;
      setDragPreview(undefined);
      setDragState(undefined);
    };
  }, [
    getDropTargetAtPointer,
    onReorder,
    startEdgeAutoScroll,
    stopEdgeAutoScroll,
    updateDropTargetAtPointer,
  ]);

  const itemData = useMemo<GroupListData>(
    () => ({
      files,
      groupId,
      orientation,
      thumbnailSize,
      activeFileId,
      selectedFileIds,
      focusedFileId,
      draggedFileId: dragState?.sourceFileId,
      dropTargetFileId: dragState?.targetFileId,
      dropPosition: dragState?.position,
      onRowFocus: handleRowFocus,
      onMoveFocus: handleMoveFocus,
      onKeyboardReorder: handleKeyboardReorder,
      onRankEdit,
      onFileClick: handleFileClick,
      onRemoveFile,
      onPointerDown: handlePointerDown,
    }),
    [
      activeFileId,
      dragState,
      files,
      focusedFileId,
      groupId,
      handleKeyboardReorder,
      handleMoveFocus,
      handleFileClick,
      handlePointerDown,
      handleRowFocus,
      onRankEdit,
      onRemoveFile,
      orientation,
      selectedFileIds,
      thumbnailSize,
    ],
  );

  const handleItemsRendered = useCallback(
    ({ visibleStartIndex, visibleStopIndex }: ListOnItemsRenderedProps) => {
      onVisibleRange(visibleStartIndex, visibleStopIndex);
    },
    [onVisibleRange],
  );
  const previewFile = dragPreview?.fileId
    ? files.find((file) => file.id === dragPreview.fileId)
    : undefined;
  const previewPortalTarget = outerRef.current?.ownerDocument.body;

  return (
    <>
      <FixedSizeList<GroupListData>
        ref={listRef}
        outerRef={outerRef}
        className="groups-panel-list config-scrollbar"
        style={{ width: '100%', height: '100%' }}
        layout={orientation}
        width={width}
        height={height}
        itemSize={itemSize}
        itemCount={files.length}
        itemData={itemData}
        itemKey={getGroupItemKey}
        initialScrollOffset={initialScrollOffset}
        overscanCount={4}
        onScroll={onScroll}
        onItemsRendered={handleItemsRendered}
      >
        {GroupFileRow}
      </FixedSizeList>
      {dragPreview !== undefined &&
        previewFile !== undefined &&
        previewPortalTarget !== undefined &&
        createPortal(
          <div
            className="groups-panel-drag-preview"
            style={{
              transform: `translate3d(${dragPreview.clientX + 14}px, ${
                dragPreview.clientY + 14
              }px, 0)`,
            }}
            aria-hidden="true"
          >
            <div className="groups-panel-drag-preview-thumbnail">
              <GroupFileThumbnail file={previewFile} />
            </div>
            <span className="groups-panel-drag-preview-name" title={previewFile.name}>
              {previewFile.name}
            </span>
          </div>,
          previewPortalTarget,
        )}
    </>
  );
};

export default GroupFileList;
