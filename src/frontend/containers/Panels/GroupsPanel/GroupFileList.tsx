import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FixedSizeList,
  ListChildComponentProps,
  ListOnItemsRenderedProps,
  ListOnScrollProps,
} from 'react-window';

import type { FileDTO } from 'src/api/file';
import type { ID } from 'src/api/id';
import GroupFileThumbnail from '../../../components/GroupFileThumbnail';
import {
  formatGroupFileRank,
  getGroupDropPosition,
  getGroupFileRank,
  getGroupRowSelectionState,
  type GroupDropPosition,
  GroupsPanelOrientation,
} from './groupPanelModel';

export const GROUP_FILE_DND_TYPE = 'application/x-allusion-group-file';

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
  onDragStart: (event: React.DragEvent<HTMLElement>, fileId: ID) => void;
  onDragEnd: () => void;
  onDragOverRow: (event: React.DragEvent<HTMLDivElement>, fileId: ID) => void;
  onDragLeaveRow: (event: React.DragEvent<HTMLDivElement>, fileId: ID) => void;
  onDropRow: (event: React.DragEvent<HTMLDivElement>, fileId: ID) => void;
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
  onReorder: (draggedFileId: ID, targetFileId: ID, position: GroupDropPosition) => void;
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
  const dragInProgressRef = useRef(false);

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
      onDragOver={(event) => data.onDragOverRow(event, file.id)}
      onDragLeave={(event) => data.onDragLeaveRow(event, file.id)}
      onDrop={(event) => data.onDropRow(event, file.id)}
    >
      <div className="groups-panel-row-content">
        <div
          className="groups-panel-row-thumbnail"
          style={{ width: data.thumbnailSize, height: data.thumbnailSize }}
          draggable
          title={`Open ${file.name} in Gallery. Drag to reorder.`}
          onDragStart={(event) => {
            dragInProgressRef.current = true;
            data.onDragStart(event, file.id);
          }}
          onDragEnd={() => {
            data.onDragEnd();
            window.setTimeout(() => {
              dragInProgressRef.current = false;
            }, 0);
          }}
          onClick={() => {
            if (!dragInProgressRef.current) {
              data.onFileClick(file);
            }
          }}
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
  onReorder,
}: GroupFileListProps) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const pendingFocusFileIdRef = useRef<ID | undefined>(undefined);
  const draggedFileIdRef = useRef<ID | undefined>(undefined);
  const [focusedFileId, setFocusedFileId] = useState<ID | undefined>(() => {
    if (activeFileId !== undefined && files.some((file) => file.id === activeFileId)) {
      return activeFileId;
    }
    return files[0]?.id;
  });
  const [dragState, setDragState] = useState<
    { sourceFileId: ID; targetFileId?: ID; position?: GroupDropPosition } | undefined
  >();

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

  const handleDragStart = useCallback((event: React.DragEvent<HTMLElement>, fileId: ID) => {
    event.stopPropagation();
    event.dataTransfer.setData(GROUP_FILE_DND_TYPE, fileId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.dropEffect = 'move';
    draggedFileIdRef.current = fileId;
    setDragState({ sourceFileId: fileId });
  }, []);

  const handleDragEnd = useCallback(() => {
    draggedFileIdRef.current = undefined;
    setDragState(undefined);
  }, []);

  const handleDragOverRow = useCallback(
    (event: React.DragEvent<HTMLDivElement>, fileId: ID) => {
      const sourceFileId = draggedFileIdRef.current;
      if (
        sourceFileId === undefined ||
        sourceFileId === fileId ||
        !event.dataTransfer.types.includes(GROUP_FILE_DND_TYPE)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      const position = getGroupDropPosition(
        orientation,
        event,
        event.currentTarget.getBoundingClientRect(),
      );
      setDragState((previous) => {
        if (
          previous !== undefined &&
          previous.sourceFileId === sourceFileId &&
          previous.targetFileId === fileId &&
          previous.position === position
        ) {
          return previous;
        }
        return { sourceFileId, targetFileId: fileId, position };
      });
    },
    [orientation],
  );

  const handleDragLeaveRow = useCallback((event: React.DragEvent<HTMLDivElement>, fileId: ID) => {
    const related = event.relatedTarget as Node | null;
    if (related !== null && event.currentTarget.contains(related)) {
      return;
    }
    setDragState((previous) => {
      if (previous === undefined || previous.targetFileId !== fileId) {
        return previous;
      }
      return { sourceFileId: previous.sourceFileId };
    });
  }, []);

  const handleDropRow = useCallback(
    (event: React.DragEvent<HTMLDivElement>, fileId: ID) => {
      const sourceFileId = draggedFileIdRef.current;
      if (
        sourceFileId === undefined ||
        sourceFileId === fileId ||
        !event.dataTransfer.types.includes(GROUP_FILE_DND_TYPE)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const position = getGroupDropPosition(
        orientation,
        event,
        event.currentTarget.getBoundingClientRect(),
      );
      draggedFileIdRef.current = undefined;
      setDragState(undefined);
      onReorder(sourceFileId, fileId, position);
    },
    [onReorder, orientation],
  );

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
      onFileClick,
      onDragStart: handleDragStart,
      onDragEnd: handleDragEnd,
      onDragOverRow: handleDragOverRow,
      onDragLeaveRow: handleDragLeaveRow,
      onDropRow: handleDropRow,
    }),
    [
      activeFileId,
      dragState,
      files,
      focusedFileId,
      groupId,
      handleDragEnd,
      handleDragLeaveRow,
      handleDragOverRow,
      handleDragStart,
      handleDropRow,
      handleKeyboardReorder,
      handleMoveFocus,
      handleRowFocus,
      onFileClick,
      onRankEdit,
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

  return (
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
  );
};

export default GroupFileList;
