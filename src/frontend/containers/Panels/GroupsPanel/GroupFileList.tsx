import React, { useCallback, useMemo } from 'react';
import {
  FixedSizeList,
  ListChildComponentProps,
  ListOnItemsRenderedProps,
  ListOnScrollProps,
} from 'react-window';

import type { FileDTO } from 'src/api/file';
import type { ID } from 'src/api/id';
import GroupFileThumbnail from '../../../components/GroupFileThumbnail';
import { formatGroupFileRank, getGroupFileRank, GroupsPanelOrientation } from './groupPanelModel';

export interface GroupListData {
  files: readonly FileDTO[];
  groupId: ID;
  orientation: GroupsPanelOrientation;
  thumbnailSize: number;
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
  listRef: React.RefObject<FixedSizeList<GroupListData>>;
  onScroll: (props: ListOnScrollProps) => void;
  onVisibleRange: (visibleStartIndex: number, visibleStopIndex: number) => void;
}

export const getGroupItemKey = (index: number, data: GroupListData): string =>
  data.files[index]?.id ?? `missing-group-file-${index}`;

const GroupFileRow = ({ index, style, data }: ListChildComponentProps<GroupListData>) => {
  const file = data.files.at(index);
  if (file === undefined) {
    return null;
  }
  const rank = getGroupFileRank(file, data.groupId);
  const rankText = formatGroupFileRank(rank);

  return (
    <div
      style={style}
      className={`groups-panel-row groups-panel-row--${data.orientation}`}
      data-file-id={file.id}
      data-group-rank={rankText}
    >
      <div
        className="groups-panel-row-thumbnail"
        style={{ width: data.thumbnailSize, height: data.thumbnailSize }}
      >
        <GroupFileThumbnail file={file} />
      </div>
      <div className="groups-panel-row-meta">
        <span className="groups-panel-row-name" title={file.name}>
          {file.name}
        </span>
        <span className="groups-panel-row-rank" title="Group rank">
          {rankText}
        </span>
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
  listRef,
  onScroll,
  onVisibleRange,
}: GroupFileListProps) => {
  const itemData = useMemo<GroupListData>(
    () => ({ files, groupId, orientation, thumbnailSize }),
    [files, groupId, orientation, thumbnailSize],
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
      className="groups-panel-list config-scrollbar"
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
