import { runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { FixedSizeList, ListOnScrollProps } from 'react-window';

import MultiSplitPane, { MultiSplitPaneProps } from 'widgets/MultiSplit/MultiSplitPane';
import { IconSet } from 'widgets/icons';
import { Callout } from 'widgets/notifications';
import { Toolbar, ToolbarButton } from 'widgets/toolbar';
import { ExtraPropertyType } from '../../../../api/extraProperty';
import type { FileDTO } from '../../../../api/file';
import type { ID } from '../../../../api/id';
import { useStore } from '../../../contexts/StoreContext';
import { AppToaster } from '../../../components/Toaster';
import type { ClientExtraProperty } from '../../../entities/ExtraProperty';
import type { ClientFile } from '../../../entities/File';
import ExtraPropertyStore from '../../../stores/ExtraPropertyStore';
import GroupFileList, { GroupListData } from './GroupFileList';
import GroupSelector from './GroupSelector';
import {
  computePrependScrollOffset,
  getCenteredGroupScrollOffset,
  getGroupNeighborLoadRequests,
  getGroupsPanelLayout,
  getInitialGroupPageHasMore,
  getInitialGroupScrollTarget,
  GROUPS_PANEL_RECENTER_STORAGE_KEY,
  GroupListScrollTarget,
  GroupsPanelOrientation,
  mergeGroupFiles,
  parseRecenterPreference,
} from './groupPanelModel';

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

type PagingDirection = 'before' | 'after';

interface PagingError {
  direction: PagingDirection;
  message: string;
}

const GROUP_PAGE_SIZE = ExtraPropertyStore.GROUP_PAGE_SIZE;

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.length > 0) {
    return error;
  }
  return 'Unknown error';
}

function readStoredRecenterPreference(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    return parseRecenterPreference(window.localStorage.getItem(GROUPS_PANEL_RECENTER_STORAGE_KEY));
  } catch {
    return true;
  }
}

function storeRecenterPreference(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(GROUPS_PANEL_RECENTER_STORAGE_KEY, JSON.stringify(enabled));
  } catch (error) {
    console.warn('Could not persist group recenter preference', error);
  }
}

const GroupsPanel = observer((props: Partial<MultiSplitPaneProps>) => {
  const { extraPropertyStore, fileStore, uiStore } = useStore();

  const activeGroupId = extraPropertyStore.activeGroupId;
  const activeGroupCandidate =
    activeGroupId !== undefined ? extraPropertyStore.get(activeGroupId) : undefined;
  const selectedGroup =
    activeGroupCandidate !== undefined &&
    activeGroupCandidate.isGroup &&
    activeGroupCandidate.type === ExtraPropertyType.number
      ? activeGroupCandidate
      : undefined;
  const selectedGroupId = selectedGroup?.id;

  const activeFileId = uiStore.firstItem?.id;
  const selectedFileCount = uiStore.fileSelection.size;
  const isSaving = fileStore.isSaving;
  const [recenterEnabled, setRecenterEnabled] = useState<boolean>(readStoredRecenterPreference);

  const [loadState, setLoadState] = useState<LoadState>('idle');
  const loadStateRef = useRef<LoadState>('idle');
  const updateLoadState = useCallback((nextState: LoadState) => {
    loadStateRef.current = nextState;
    setLoadState(nextState);
  }, []);

  const [files, setFilesState] = useState<FileDTO[]>([]);
  const filesRef = useRef<FileDTO[]>([]);
  const setFiles = useCallback((nextFiles: FileDTO[]) => {
    filesRef.current = nextFiles;
    setFilesState(nextFiles);
  }, []);

  const [errorMessage, setErrorMessage] = useState<string>();
  const [pagingError, setPagingError] = useState<PagingError>();
  const [pagingRequestCount, setPagingRequestCount] = useState(0);

  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const contentRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<FixedSizeList<GroupListData>>(null);

  const activeGroupIdRef = useRef<ID | undefined>(selectedGroupId);
  const activeFileIdRef = useRef<ID | undefined>(activeFileId);
  const recenterEnabledRef = useRef(recenterEnabled);
  activeGroupIdRef.current = selectedGroupId;
  activeFileIdRef.current = activeFileId;
  recenterEnabledRef.current = recenterEnabled;

  const loadGenerationRef = useRef(0);
  const pagingBeforeRef = useRef(false);
  const pagingAfterRef = useRef(false);
  const hasMoreRef = useRef({ before: false, after: false });
  const pendingInitialScrollRef = useRef<GroupListScrollTarget>();
  const pendingPrependCountRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const anchorIndexRef = useRef(0);

  const previousActiveFileIdRef = useRef(activeFileId);
  const wasSavingRef = useRef(isSaving);
  const renderedOrientationRef = useRef<GroupsPanelOrientation>('vertical');
  const listKeyRef = useRef(0);
  const initialScrollOffsetRef = useRef(0);

  const clearLoadState = useCallback(() => {
    loadGenerationRef.current += 1;
    pagingBeforeRef.current = false;
    pagingAfterRef.current = false;
    hasMoreRef.current = { before: false, after: false };
    pendingInitialScrollRef.current = undefined;
    pendingPrependCountRef.current = 0;
    setFiles([]);
    setErrorMessage(undefined);
    setPagingError(undefined);
    setPagingRequestCount(0);
    updateLoadState('idle');
  }, [setFiles, updateLoadState]);

  const loadInitialPage = useCallback(
    async (groupId: ID, allowActiveFileCentering: boolean) => {
      const generation = ++loadGenerationRef.current;
      const activeFileToCenter = allowActiveFileCentering ? activeFileIdRef.current : undefined;

      pagingBeforeRef.current = false;
      pagingAfterRef.current = false;
      hasMoreRef.current = { before: false, after: false };
      pendingInitialScrollRef.current = undefined;
      pendingPrependCountRef.current = 0;
      setPagingError(undefined);
      setPagingRequestCount(0);
      setErrorMessage(undefined);
      updateLoadState('loading');
      setFiles([]);

      try {
        const page = await extraPropertyStore.fetchFirstGroupPage(
          groupId,
          GROUP_PAGE_SIZE,
          activeFileToCenter,
        );
        if (generation !== loadGenerationRef.current) {
          return;
        }
        const nextFiles = mergeGroupFiles([], page.files, 'replace').files;
        hasMoreRef.current = getInitialGroupPageHasMore(
          nextFiles,
          activeFileToCenter,
          GROUP_PAGE_SIZE,
        );
        pendingInitialScrollRef.current = getInitialGroupScrollTarget(
          nextFiles,
          activeFileToCenter,
        );
        setFiles(nextFiles);
        updateLoadState('ready');
      } catch (error) {
        if (generation !== loadGenerationRef.current) {
          return;
        }
        hasMoreRef.current = { before: false, after: false };
        setFiles([]);
        setErrorMessage(getErrorMessage(error));
        updateLoadState('error');
      }
    },
    [extraPropertyStore, setFiles, updateLoadState],
  );

  const loadNeighborPage = useCallback(
    async (direction: PagingDirection) => {
      const groupId = activeGroupIdRef.current;
      const generation = loadGenerationRef.current;
      if (
        groupId === undefined ||
        loadStateRef.current !== 'ready' ||
        !hasMoreRef.current[direction]
      ) {
        return;
      }

      const isBefore = direction === 'before';
      const pagingFlag = isBefore ? pagingBeforeRef : pagingAfterRef;
      if (pagingFlag.current) {
        return;
      }
      const snapshot = filesRef.current;
      if (snapshot.length === 0) {
        return;
      }
      const edgeFile = isBefore ? snapshot[0] : snapshot[snapshot.length - 1];

      pagingFlag.current = true;
      setPagingRequestCount((count) => count + 1);
      setPagingError(undefined);

      try {
        const page = isBefore
          ? await extraPropertyStore.fetchPreviousGroupPage(groupId, edgeFile, GROUP_PAGE_SIZE)
          : await extraPropertyStore.fetchNextGroupPage(groupId, edgeFile, GROUP_PAGE_SIZE);
        if (generation !== loadGenerationRef.current) {
          return;
        }
        const merged = mergeGroupFiles(filesRef.current, page.files, direction);
        if (isBefore && merged.addedCount > 0) {
          pendingPrependCountRef.current += merged.addedCount;
        }
        const reachedEnd = page.files.length < GROUP_PAGE_SIZE || merged.addedCount === 0;
        hasMoreRef.current = {
          ...hasMoreRef.current,
          [direction]: !reachedEnd,
        };
        if (merged.addedCount > 0) {
          setFiles(merged.files);
        }
      } catch (error) {
        if (generation !== loadGenerationRef.current) {
          return;
        }
        setPagingError({ direction, message: getErrorMessage(error) });
      } finally {
        if (generation === loadGenerationRef.current) {
          pagingFlag.current = false;
          setPagingRequestCount((count) => Math.max(0, count - 1));
        }
      }
    },
    [extraPropertyStore, setFiles],
  );

  // Measure the panel content so the virtualized axis follows its larger side.
  useLayoutEffect(() => {
    const container = contentRef.current;
    if (container === null) {
      return;
    }
    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(0, Math.round(rect.width));
      const height = Math.max(0, Math.round(rect.height));
      setViewport((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    updateSize();

    const view = container.ownerDocument.defaultView;
    const ResizeObserverImpl =
      view?.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
    if (ResizeObserverImpl === undefined) {
      view?.addEventListener('resize', updateSize);
      return () => view?.removeEventListener('resize', updateSize);
    }
    const observer = new ResizeObserverImpl(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Persist the preference to the panel store while keeping localStorage as the source on load.
  useLayoutEffect(() => {
    extraPropertyStore.setGroupActiveFileRecenteringEnabled(recenterEnabled);
  }, [extraPropertyStore, recenterEnabled]);

  // Invalidate pending requests when the panel unmounts.
  useLayoutEffect(() => {
    return () => {
      loadGenerationRef.current += 1;
    };
  }, []);

  // A group selection change always loads that group's own page.
  useLayoutEffect(() => {
    if (selectedGroupId === undefined) {
      clearLoadState();
      return;
    }
    void loadInitialPage(selectedGroupId, recenterEnabledRef.current);
  }, [selectedGroupId, loadInitialPage, clearLoadState]);

  // Refresh the visible group page once local file edits have been saved.
  useLayoutEffect(() => {
    const wasSaving = wasSavingRef.current;
    wasSavingRef.current = isSaving;
    if (!wasSaving || isSaving || selectedGroupId === undefined) {
      return;
    }
    void loadInitialPage(selectedGroupId, recenterEnabledRef.current);
  }, [isSaving, selectedGroupId, loadInitialPage]);

  // Follow active Gallery file changes only while automatic recentering is enabled.
  useLayoutEffect(() => {
    const previousActiveFileId = previousActiveFileIdRef.current;
    previousActiveFileIdRef.current = activeFileId;
    if (previousActiveFileId === activeFileId) {
      return;
    }
    if (!recenterEnabledRef.current) {
      return;
    }
    const groupId = activeGroupIdRef.current;
    if (groupId === undefined) {
      return;
    }
    void loadInitialPage(groupId, true);
  }, [activeFileId, loadInitialPage]);

  const handleSelectGroup = useCallback(
    (group: ClientExtraProperty) => {
      extraPropertyStore.setActiveGroup(group.id);
    },
    [extraPropertyStore],
  );

  const handleReload = useCallback(() => {
    if (selectedGroupId === undefined) {
      return;
    }
    void loadInitialPage(selectedGroupId, recenterEnabledRef.current);
  }, [selectedGroupId, loadInitialPage]);

  const handleToggleRecenter = useCallback(() => {
    const nextValue = !recenterEnabledRef.current;
    recenterEnabledRef.current = nextValue;
    setRecenterEnabled(nextValue);
    storeRecenterPreference(nextValue);
  }, []);

  const handleViewInGallery = useCallback(() => {
    if (selectedGroup === undefined) {
      return;
    }
    void fileStore.viewExtraPropertyInGallery(selectedGroup).catch((error) => {
      console.error('Could not view group in gallery', error);
    });
  }, [fileStore, selectedGroup]);

  const handleAddSelectedToGroup = useCallback(async () => {
    if (selectedGroup === undefined) {
      return;
    }
    let files: ClientFile[] = [];
    let addedCount = 0;
    let groupName = '';
    runInAction(() => {
      files = Array.from(uiStore.fileSelection);
      if (files.length === 0) {
        return;
      }
      addedCount = files.filter((file) => !file.extraProperties.has(selectedGroup)).length;
      groupName = selectedGroup.name;
    });
    if (files.length === 0) {
      return;
    }
    try {
      await extraPropertyStore.dispatchOnFiles(files, selectedGroup, undefined, false);
      AppToaster.show({
        message:
          addedCount > 0
            ? `Added ${addedCount} ${addedCount === 1 ? 'file' : 'files'} to group "${groupName}".`
            : `Selected files are already in group "${groupName}".`,
        type: addedCount > 0 ? 'success' : 'info',
        timeout: 3000,
      });
    } catch (error) {
      console.error('Could not add selected files to a group', error);
      AppToaster.show({
        message: `Could not add selected files to group "${groupName}".`,
        type: 'error',
        timeout: 5000,
      });
    }
  }, [extraPropertyStore, selectedGroup, uiStore]);

  const handleRetryPaging = useCallback(() => {
    if (pagingError === undefined) {
      return;
    }
    const direction = pagingError.direction;
    setPagingError(undefined);
    void loadNeighborPage(direction);
  }, [pagingError, loadNeighborPage]);

  const handleScroll = useCallback(({ scrollOffset }: ListOnScrollProps) => {
    scrollOffsetRef.current = scrollOffset;
  }, []);

  const handleVisibleRange = useCallback(
    (visibleStartIndex: number, visibleStopIndex: number) => {
      if (visibleStartIndex >= 0) {
        anchorIndexRef.current = visibleStartIndex;
      }
      const requests = getGroupNeighborLoadRequests(
        visibleStartIndex,
        visibleStopIndex,
        filesRef.current.length,
      );
      if (requests.before) {
        void loadNeighborPage('before');
      }
      if (requests.after) {
        void loadNeighborPage('after');
      }
    },
    [loadNeighborPage],
  );

  const { orientation, thumbnailSize, itemSize } = getGroupsPanelLayout(
    viewport.width,
    viewport.height,
  );
  const viewportExtent = orientation === 'horizontal' ? viewport.width : viewport.height;
  const canRenderList = viewport.width > 0 && viewport.height > 0;

  if (renderedOrientationRef.current !== orientation) {
    const maxIndex = Math.max(0, filesRef.current.length - 1);
    const anchorIndex = Math.min(Math.max(0, anchorIndexRef.current), maxIndex);
    renderedOrientationRef.current = orientation;
    listKeyRef.current += 1;
    initialScrollOffsetRef.current = anchorIndex * itemSize;
    scrollOffsetRef.current = initialScrollOffsetRef.current;
  }

  const initialTarget = files.length > 0 ? pendingInitialScrollRef.current : undefined;
  if (initialTarget !== undefined) {
    if (initialTarget.kind === 'item') {
      const index = Math.min(Math.max(0, initialTarget.index), files.length - 1);
      const centeredOffset = getCenteredGroupScrollOffset(
        index,
        files.length,
        itemSize,
        viewportExtent,
      );
      initialScrollOffsetRef.current = centeredOffset;
      scrollOffsetRef.current = centeredOffset;
      anchorIndexRef.current = index;
    } else {
      initialScrollOffsetRef.current = 0;
      scrollOffsetRef.current = 0;
      anchorIndexRef.current = 0;
    }
  }

  // Apply initial centering and compensate scroll position after prepending pages.
  useLayoutEffect(() => {
    if (files.length === 0) {
      pendingInitialScrollRef.current = undefined;
      pendingPrependCountRef.current = 0;
      return;
    }
    if (!canRenderList) {
      return;
    }

    const initialTarget = pendingInitialScrollRef.current;
    if (initialTarget !== undefined) {
      pendingInitialScrollRef.current = undefined;
      if (initialTarget.kind === 'item') {
        const index = Math.min(Math.max(0, initialTarget.index), files.length - 1);
        const centeredOffset = getCenteredGroupScrollOffset(
          index,
          files.length,
          itemSize,
          viewportExtent,
        );
        anchorIndexRef.current = index;
        scrollOffsetRef.current = centeredOffset;
        listRef.current?.scrollTo(centeredOffset);
      } else {
        anchorIndexRef.current = 0;
        scrollOffsetRef.current = 0;
        listRef.current?.scrollTo(0);
      }
    }

    const prependedCount = pendingPrependCountRef.current;
    if (prependedCount > 0) {
      pendingPrependCountRef.current = 0;
      const adjustedOffset = computePrependScrollOffset(
        scrollOffsetRef.current,
        prependedCount,
        itemSize,
      );
      scrollOffsetRef.current = adjustedOffset;
      listRef.current?.scrollTo(adjustedOffset);
    }
  }, [files, itemSize, viewportExtent, canRenderList]);

  let panelBody: React.ReactNode;
  if (selectedGroup === undefined) {
    panelBody = (
      <div className="groups-panel-status">
        <Callout icon={IconSet.FILE_GROUP}>
          Choose or create a group in the toolbar to list its files.
        </Callout>
      </div>
    );
  } else if (loadState === 'idle' || loadState === 'loading') {
    panelBody = (
      <div className="groups-panel-status groups-panel-loading" role="status" aria-live="polite">
        <span className="groups-panel-spinner">{IconSet.LOADING}</span>
        <span>Loading group files...</span>
      </div>
    );
  } else if (loadState === 'error') {
    panelBody = (
      <div className="groups-panel-status">
        <Callout icon={IconSet.WARNING} header="Could not load group files">
          <p>{errorMessage ?? 'Unknown error'}</p>
          <button type="button" className="btn-minimal" onClick={handleReload}>
            Retry
          </button>
        </Callout>
      </div>
    );
  } else if (files.length === 0) {
    panelBody = (
      <div className="groups-panel-status">
        <Callout icon={IconSet.INFO}>No files are assigned to this group yet.</Callout>
      </div>
    );
  } else if (canRenderList) {
    panelBody = (
      <>
        <div
          id="groups-panel-list"
          className="groups-panel-list-wrapper"
          data-orientation={orientation}
          aria-busy={pagingRequestCount > 0}
        >
          <GroupFileList
            key={listKeyRef.current}
            files={files}
            groupId={selectedGroup.id}
            orientation={orientation}
            thumbnailSize={thumbnailSize}
            itemSize={itemSize}
            width={viewport.width}
            height={viewport.height}
            initialScrollOffset={initialScrollOffsetRef.current}
            listRef={listRef}
            onScroll={handleScroll}
            onVisibleRange={handleVisibleRange}
          />
        </div>
        {pagingError !== undefined && (
          <div className="groups-panel-paging-error" role="alert">
            <span>Could not load more group files. {pagingError.message}</span>
            <button type="button" className="btn-minimal" onClick={handleRetryPaging}>
              Retry
            </button>
          </div>
        )}
        {pagingRequestCount > 0 && (
          <div className="groups-panel-paging-indicator" role="status" aria-live="polite">
            <span className="groups-panel-spinner">{IconSet.LOADING}</span>
            <span>Loading more...</span>
          </div>
        )}
      </>
    );
  } else {
    panelBody = <div className="groups-panel-status" />;
  }

  const body = (
    <div
      ref={contentRef}
      id="groups-panel-content"
      className={`groups-panel-content groups-panel-content--${orientation}`}
    >
      {panelBody}
    </div>
  );

  return (
    <MultiSplitPane
      id="groups"
      title="Groups"
      className="groups-panel"
      dockMode
      {...props}
      headerToolbar={
        <Toolbar controls="groups-panel-content" isCompact>
          <GroupSelector activeGroupName={selectedGroup?.name} onSelect={handleSelectGroup} />
          <ToolbarButton
            icon={IconSet.PLUS}
            text="Add selected"
            tooltip="Add selected gallery files to the active group"
            onClick={handleAddSelectedToGroup}
            disabled={selectedGroup === undefined || selectedFileCount === 0}
          />
          <ToolbarButton
            icon={IconSet.RELOAD}
            text="Reload"
            tooltip="Reload group files"
            onClick={handleReload}
            disabled={selectedGroup === undefined}
          />
          <ToolbarButton
            icon={IconSet.PREVIEW}
            text="Auto-recenter"
            tooltip="Recenter on the active gallery file when it changes"
            onClick={handleToggleRecenter}
            pressed={recenterEnabled}
          />
          <ToolbarButton
            icon={IconSet.VIEW_GRID}
            text="View in Gallery"
            tooltip="Replace Gallery filters and sort by this group's rank"
            onClick={handleViewInGallery}
            disabled={
              selectedGroup === undefined || loadState === 'loading' || loadState === 'error'
            }
          />
        </Toolbar>
      }
    >
      {body}
    </MultiSplitPane>
  );
});

export default GroupsPanel;
