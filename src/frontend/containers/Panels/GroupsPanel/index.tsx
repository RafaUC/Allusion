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
import {
  ClientExtraPropertySearchCriteria,
  ClientFileSearchCriteria,
} from '../../../entities/SearchCriteria';
import { ClientSearchGroup, isClientSearchGroup } from '../../../entities/SearchItem';
import ExtraPropertyStore, { parseFiniteRank } from '../../../stores/ExtraPropertyStore';
import GroupFileList, { GroupListData } from './GroupFileList';
import GroupSelector from './GroupSelector';
import {
  computePrependScrollOffset,
  getCenteredGroupScrollOffset,
  getExternalGroupRankUpdates,
  getGroupNeighborLoadRequests,
  getGroupsPanelLayout,
  getInitialGroupPageHasMore,
  getInitialGroupScrollTarget,
  getSelectedGroupFileIds,
  GROUPS_PANEL_GALLERY_SYNC_STORAGE_KEY,
  GroupDropPosition,
  GroupListScrollTarget,
  GroupsPanelOrientation,
  mergeGroupFiles,
  moveGroupFileOptimistically,
  parseGallerySyncPreference,
  resolveActiveGroupForFile,
  setGroupFileRankOptimistically,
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

function readStoredGallerySyncPreference(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    return parseGallerySyncPreference(
      window.localStorage.getItem(GROUPS_PANEL_GALLERY_SYNC_STORAGE_KEY),
    );
  } catch {
    return true;
  }
}

function storeGallerySyncPreference(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(GROUPS_PANEL_GALLERY_SYNC_STORAGE_KEY, JSON.stringify(enabled));
  } catch (error) {
    console.warn('Could not persist Gallery synchronization preference', error);
  }
}

function isGroupContentFilterActive(
  searchRootGroup: ClientSearchGroup,
  isQueryView: boolean,
  groupId: ID,
): boolean {
  if (!isQueryView) {
    return false;
  }
  const criteria: ClientFileSearchCriteria[] = [];
  const collectCriteria = (group: ClientSearchGroup) => {
    for (const child of group.children) {
      if (isClientSearchGroup(child)) {
        collectCriteria(child);
      } else {
        criteria.push(child);
      }
    }
  };
  collectCriteria(searchRootGroup);
  const criterion = criteria.length === 1 ? criteria[0] : undefined;
  return (
    criterion instanceof ClientExtraPropertySearchCriteria &&
    criterion.key === 'extraProperties' &&
    criterion.operator === 'existsInFile' &&
    criterion.value[0] === groupId
  );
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
  const selectedGroupName = selectedGroup?.name;

  const activeFileId = uiStore.firstSelectedFile?.id;
  const selectedFileCount = uiStore.fileSelection.size;
  const selectedFileIds = getSelectedGroupFileIds(uiStore.fileSelection);
  const isSelectionInActiveGroup =
    selectedGroup !== undefined &&
    selectedFileCount > 0 &&
    Array.from(uiStore.fileSelection).every((file) => file.extraProperties.has(selectedGroup));
  const isSaving = fileStore.isSaving;
  const [announcement, setAnnouncement] = useState('');
  const announce = useCallback((message: string) => {
    setAnnouncement(message);
  }, []);
  const [gallerySyncEnabled, setGallerySyncEnabled] = useState<boolean>(
    readStoredGallerySyncPreference,
  );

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
  const gallerySyncEnabledRef = useRef(gallerySyncEnabled);
  activeGroupIdRef.current = selectedGroupId;
  activeFileIdRef.current = activeFileId;
  gallerySyncEnabledRef.current = gallerySyncEnabled;

  const loadGenerationRef = useRef(0);
  const pagingBeforeRef = useRef(false);
  const pagingAfterRef = useRef(false);
  const hasMoreRef = useRef({ before: false, after: false });
  const pendingInitialScrollRef = useRef<GroupListScrollTarget>();
  const pendingPrependCountRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const anchorIndexRef = useRef(0);

  const previousActiveFileIdRef = useRef(activeFileId);
  const previousGallerySyncEnabledRef = useRef(gallerySyncEnabled);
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
      // Floor the measured size so the virtualized list never extends past its
      // wrapper by a subpixel and creates scrollbars on the wrapper itself.
      const width = Math.max(0, Math.floor(rect.width));
      const height = Math.max(0, Math.floor(rect.height));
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
    extraPropertyStore.setGroupGallerySyncEnabled(gallerySyncEnabled);
  }, [extraPropertyStore, gallerySyncEnabled]);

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
    void loadInitialPage(selectedGroupId, gallerySyncEnabledRef.current);
  }, [selectedGroupId, loadInitialPage, clearLoadState]);

  // Refresh the visible group page once local file edits have been saved.
  useLayoutEffect(() => {
    const wasSaving = wasSavingRef.current;
    wasSavingRef.current = isSaving;
    if (!wasSaving || isSaving || selectedGroupId === undefined) {
      return;
    }
    void loadInitialPage(selectedGroupId, gallerySyncEnabledRef.current);
  }, [isSaving, selectedGroupId, loadInitialPage]);

  // Synchronize Gallery selection only while this panel is linked to the Gallery.
  useLayoutEffect(() => {
    const previousActiveFileId = previousActiveFileIdRef.current;
    const wasGallerySyncEnabled = previousGallerySyncEnabledRef.current;
    previousActiveFileIdRef.current = activeFileId;
    previousGallerySyncEnabledRef.current = gallerySyncEnabled;
    if (
      !gallerySyncEnabled ||
      (wasGallerySyncEnabled && previousActiveFileId === activeFileId) ||
      activeFileId === undefined
    ) {
      return;
    }

    const groupId = activeGroupIdRef.current;
    const fileGroupIds = runInAction(() => {
      const groupIds: ID[] = [];
      const clientFile = fileStore.get(activeFileId);
      if (clientFile !== undefined) {
        for (const extraProperty of clientFile.extraProperties.keys()) {
          if (extraProperty.isGroup && extraProperty.type === ExtraPropertyType.number) {
            groupIds.push(extraProperty.id);
          }
        }
      } else {
        const dto = filesRef.current.find((file) => file.id === activeFileId);
        if (dto !== undefined) {
          for (const extraPropertyId of Object.keys(dto.extraProperties)) {
            const extraProperty = extraPropertyStore.get(extraPropertyId);
            if (
              extraProperty !== undefined &&
              extraProperty.isGroup &&
              extraProperty.type === ExtraPropertyType.number
            ) {
              groupIds.push(extraPropertyId);
            }
          }
        }
      }
      return groupIds;
    });

    const { hasActiveGroup, firstGroupId } = resolveActiveGroupForFile(fileGroupIds, groupId);
    if (firstGroupId === undefined) {
      return;
    }
    if (groupId === undefined || !hasActiveGroup) {
      if (firstGroupId !== groupId) {
        extraPropertyStore.setActiveGroup(firstGroupId);
      }
      return;
    }

    const index = filesRef.current.findIndex((file) => file.id === activeFileId);
    if (index >= 0) {
      listRef.current?.scrollToItem(index, 'center');
      return;
    }
    void loadInitialPage(groupId, true);
  }, [activeFileId, extraPropertyStore, fileStore, gallerySyncEnabled, loadInitialPage]);

  const handleSelectGroup = useCallback(
    (group: ClientExtraProperty) => {
      let groupName = '';
      runInAction(() => {
        groupName = group.name;
      });
      extraPropertyStore.setActiveGroup(group.id);
      announce(`Active group: ${groupName}`);
    },
    [announce, extraPropertyStore],
  );

  const handleReload = useCallback(() => {
    if (selectedGroupId === undefined) {
      return;
    }
    announce(`Reloading group ${selectedGroupName ?? ''}.`);
    void loadInitialPage(selectedGroupId, gallerySyncEnabledRef.current);
  }, [announce, loadInitialPage, selectedGroupId, selectedGroupName]);

  const handleToggleGallerySync = useCallback(() => {
    const nextValue = !gallerySyncEnabledRef.current;
    gallerySyncEnabledRef.current = nextValue;
    setGallerySyncEnabled(nextValue);
    storeGallerySyncPreference(nextValue);
    announce(`Gallery synchronization ${nextValue ? 'enabled' : 'disabled'}.`);
  }, [announce]);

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
    const isAllFilesSelected = runInAction(() => uiStore.isAllFilesSelected);
    if (addedCount === 0) {
      const fileCount = files.length;
      const fileLabel = fileCount === 1 ? 'file' : 'files';
      const confirmed = contentRef.current?.ownerDocument.defaultView?.confirm(
        `Remove ${fileCount} selected ${fileLabel} from group "${groupName}"?`,
      );
      if (confirmed !== true) {
        return;
      }

      if (isAllFilesSelected) {
        let removalStatus: string | undefined;
        await fileStore.dispatchToFilteredFiles(
          async (batchFiles) => extraPropertyStore.removeFromFiles(batchFiles, selectedGroup),
          undefined,
          undefined,
          (_total, _successCount, status) => {
            removalStatus = status;
          },
        );
        if (removalStatus !== 'success') {
          announce(`Could not remove selected files from group "${groupName}".`);
          AppToaster.show({
            message: `Could not remove selected files from group "${groupName}".`,
            type: 'error',
            timeout: 5000,
          });
          return;
        }
        if (activeGroupIdRef.current === selectedGroup.id) {
          void loadInitialPage(selectedGroup.id, gallerySyncEnabledRef.current);
        }
        announce(`Removed selected files from group "${groupName}".`);
        AppToaster.show({
          message: `Removed selected files from group "${groupName}".`,
          type: 'success',
          timeout: 3000,
        });
        return;
      }

      const selectedIds = new Set(files.map((file) => file.id));
      extraPropertyStore.removeFromFiles(files, selectedGroup);
      setFiles(filesRef.current.filter((file) => !selectedIds.has(file.id)));
      announce(`Removed ${fileCount} ${fileLabel} from group "${groupName}".`);
      AppToaster.show({
        message: `Removed ${fileCount} ${fileLabel} from group "${groupName}".`,
        type: 'success',
        timeout: 3000,
      });
      return;
    }

    try {
      await extraPropertyStore.dispatchOnFiles(files, selectedGroup, undefined, false);
      AppToaster.show({
        message: `Added ${addedCount} ${
          addedCount === 1 ? 'file' : 'files'
        } to group "${groupName}".`,
        type: 'success',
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
  }, [announce, extraPropertyStore, fileStore, loadInitialPage, selectedGroup, setFiles, uiStore]);

  const refreshGroupPage = useCallback(
    async (groupId: ID): Promise<void> => {
      const generation = ++loadGenerationRef.current;
      const activeFileToCenter = gallerySyncEnabledRef.current
        ? activeFileIdRef.current
        : undefined;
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
        pagingBeforeRef.current = false;
        pagingAfterRef.current = false;
        pendingPrependCountRef.current = 0;
        setPagingError(undefined);
        setPagingRequestCount(0);
        setErrorMessage(undefined);
        setFiles(nextFiles);
        updateLoadState('ready');
      } catch (error) {
        if (generation !== loadGenerationRef.current) {
          return;
        }
        console.error('Could not refresh group files', error);
        announce('Could not refresh the group files.');
      }
    },
    [announce, extraPropertyStore, setFiles, updateLoadState],
  );

  const handleReorder = useCallback(
    (draggedFileId: ID, targetFileId: ID, position: GroupDropPosition) => {
      const groupId = activeGroupIdRef.current;
      if (groupId === undefined) {
        return;
      }
      const currentFiles = filesRef.current;
      const targetIndex = currentFiles.findIndex((file) => file.id === targetFileId);
      if (targetIndex < 0) {
        return;
      }
      if (position === 'before' && targetIndex === 0 && hasMoreRef.current.before) {
        announce('Load earlier files before dropping at the top of the group.');
        return;
      }
      if (
        position === 'after' &&
        targetIndex === currentFiles.length - 1 &&
        hasMoreRef.current.after
      ) {
        announce('Load more files before dropping at the end of the group.');
        return;
      }

      const optimistic = moveGroupFileOptimistically(
        currentFiles,
        groupId,
        draggedFileId,
        targetFileId,
        position,
      );
      if (optimistic === undefined) {
        return;
      }
      const draggedName = currentFiles.find((file) => file.id === draggedFileId)?.name ?? 'File';
      // The same approximate rank drives both the optimistic row state and the backend update.
      const writePromise = extraPropertyStore.moveFileInGroup(
        groupId,
        draggedFileId,
        optimistic.rank,
      );
      setFiles(optimistic.files);

      void (async () => {
        try {
          const moved = await writePromise;
          if (!moved) {
            announce(`Could not move ${draggedName}.`);
            await refreshGroupPage(groupId);
            return;
          }
          await refreshGroupPage(groupId);
          const trueRank = filesRef.current.find((file) => file.id === draggedFileId)
            ?.extraProperties[groupId];
          announce(
            typeof trueRank === 'number' && Number.isFinite(trueRank)
              ? `Moved ${draggedName} to rank ${trueRank}.`
              : `Moved ${draggedName}.`,
          );
        } catch (error) {
          console.error('Could not reorder group files', error);
          announce(`Could not move ${draggedName}.`);
          await refreshGroupPage(groupId);
        }
      })();
    },
    [announce, extraPropertyStore, refreshGroupPage, setFiles],
  );

  const handleRankEdit = useCallback(
    (fileId: ID, input: string): Promise<boolean> => {
      const groupId = activeGroupIdRef.current;
      if (groupId === undefined) {
        return Promise.resolve(false);
      }
      const parsedRank = parseFiniteRank(input);
      if (parsedRank === undefined) {
        announce('Enter a finite numeric rank.');
        return Promise.resolve(false);
      }
      const currentFiles = filesRef.current;
      const optimistic = setGroupFileRankOptimistically(currentFiles, groupId, fileId, parsedRank);
      if (optimistic === undefined) {
        return Promise.resolve(false);
      }
      const fileName = currentFiles.find((file) => file.id === fileId)?.name ?? 'File';
      const writePromise = extraPropertyStore.setFileRankInGroup(groupId, fileId, input);
      setFiles(optimistic.files);

      void (async () => {
        try {
          const updated = await writePromise;
          if (!updated) {
            announce(`Could not update rank for ${fileName}.`);
            await refreshGroupPage(groupId);
            return;
          }
          await refreshGroupPage(groupId);
          const trueRank = filesRef.current.find((file) => file.id === fileId)?.extraProperties[
            groupId
          ];
          announce(
            typeof trueRank === 'number' && Number.isFinite(trueRank)
              ? `Set rank for ${fileName} to ${trueRank}.`
              : `Set rank for ${fileName} to ${parsedRank}.`,
          );
        } catch (error) {
          console.error('Could not update group file rank', error);
          announce(`Could not update rank for ${fileName}.`);
          await refreshGroupPage(groupId);
        }
      })();
      return Promise.resolve(true);
    },
    [announce, extraPropertyStore, refreshGroupPage, setFiles],
  );

  const handleRemoveFile = useCallback(
    (file: FileDTO) => {
      const group = selectedGroup;
      if (group === undefined) {
        return;
      }
      const clientFile = fileStore.get(file.id);
      if (clientFile === undefined) {
        announce(`Could not remove ${file.name} from the active group.`);
        return;
      }
      extraPropertyStore.removeFromFiles([clientFile], group);
      setFiles(filesRef.current.filter((candidate) => candidate.id !== file.id));
      announce(`Removed ${file.name} from group ${group.name}.`);
    },
    [announce, extraPropertyStore, fileStore, selectedGroup, setFiles],
  );

  const handleExternalDrop = useCallback(
    async (
      absolutePaths: readonly string[],
      targetFileId: ID | undefined,
      position: GroupDropPosition,
    ): Promise<void> => {
      const groupId = activeGroupIdRef.current;
      if (groupId === undefined) {
        announce('Select a group before dropping files into it.');
        return;
      }
      if (absolutePaths.length === 0) {
        announce('Could not resolve the dropped files.');
        return;
      }
      const draggedFileIds = await fileStore.resolveFileIdsByAbsolutePaths(absolutePaths);
      if (activeGroupIdRef.current !== groupId) {
        return;
      }
      if (draggedFileIds.length === 0) {
        announce('Could not resolve the dropped files.');
        return;
      }

      const currentFiles = filesRef.current;
      const targetIndex = currentFiles.findIndex((file) => file.id === targetFileId);
      if (position === 'before' && targetIndex === 0 && hasMoreRef.current.before) {
        announce('Load earlier files before dropping at the top of the group.');
        return;
      }
      const draggedIds = new Set(draggedFileIds);
      const insertIndex =
        targetFileId === undefined
          ? currentFiles.length
          : targetIndex + (position === 'after' ? 1 : 0);
      const hasDestinationAfterDrop =
        targetIndex >= 0 &&
        currentFiles.slice(insertIndex).some((file) => !draggedIds.has(file.id));
      if (
        (targetFileId === undefined || (targetIndex >= 0 && !hasDestinationAfterDrop)) &&
        hasMoreRef.current.after
      ) {
        announce('Load more files before dropping at the end of the group.');
        return;
      }

      const updates = getExternalGroupRankUpdates(
        currentFiles,
        groupId,
        draggedFileIds,
        targetFileId,
        position,
      );
      if (updates.length === 0) {
        announce('Could not determine the drop position in the active group.');
        return;
      }

      try {
        await extraPropertyStore.updateFileRanksInGroup(groupId, updates);
        await refreshGroupPage(groupId);
        announce(
          `Added or reordered ${updates.length} ${
            updates.length === 1 ? 'file' : 'files'
          } in the active group.`,
        );
      } catch (error) {
        console.error('Could not assign dropped files to group', error);
        announce('Could not assign the dropped files to the active group.');
        await refreshGroupPage(groupId);
      }
    },
    [announce, extraPropertyStore, fileStore, refreshGroupPage],
  );

  const handleFileClick = useCallback(
    (file: FileDTO) => {
      const group = selectedGroup;
      if (group === undefined) {
        return;
      }
      const isViewingGroup = runInAction(() =>
        isGroupContentFilterActive(uiStore.searchRootGroup, fileStore.showsQueryContent, group.id),
      );
      const revealPromise = isViewingGroup
        ? fileStore.revealFileInGallery(file)
        : fileStore.viewExtraPropertyInGallery(group, file);
      void revealPromise.catch((error) => {
        console.error('Could not reveal group file in gallery', error);
      });
    },
    [fileStore, selectedGroup, uiStore],
  );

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
          role="listbox"
          aria-multiselectable="true"
          aria-label={selectedGroupName ? `Files in group ${selectedGroupName}` : 'Group files'}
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
            activeFileId={gallerySyncEnabled ? activeFileId : undefined}
            selectedFileIds={selectedFileIds}
            listRef={listRef}
            onScroll={handleScroll}
            onVisibleRange={handleVisibleRange}
            onRankEdit={handleRankEdit}
            onFileClick={handleFileClick}
            onRemoveFile={handleRemoveFile}
            onReorder={handleReorder}
            onExternalDrop={handleExternalDrop}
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
      <div className="groups-panel-live-region" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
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
          <GroupSelector activeGroupName={selectedGroupName} onSelect={handleSelectGroup} />
          <ToolbarButton
            icon={isSelectionInActiveGroup ? IconSet.MINUS : IconSet.PLUS}
            text={isSelectionInActiveGroup ? 'Remove selected' : 'Add selected'}
            tooltip={
              isSelectionInActiveGroup
                ? 'Remove selected gallery files from the active group'
                : 'Add selected gallery files to the active group'
            }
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
            text="Sync with Gallery"
            tooltip="Follow the Gallery's selected group and file in this panel"
            onClick={handleToggleGallerySync}
            pressed={gallerySyncEnabled}
          />
          <ToolbarButton
            icon={IconSet.VIEW_GRID}
            text="View group in main gallery"
            tooltip="Show this group in the main gallery"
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
