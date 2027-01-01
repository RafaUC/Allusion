import { observer } from 'mobx-react-lite';
import React, { useCallback } from 'react';

import { IconSet } from 'widgets';
import { ToolbarButton } from 'widgets/toolbar';
import { useStore } from '../../contexts/StoreContext';
import { ClientTagSearchCriteria } from '../../entities/SearchCriteria';

// Tooltip info
const enum TooltipInfo {
  AllImages = 'View all images in library',
  Untagged = 'View all untagged images',
  Missing = 'View missing images on your system',
}

/**
 * Content-scope controls for filtering the gallery by all/untagged/missing.
 *
 * They are plain toolbar buttons so the same styles, tooltips and compact
 * behavior apply in the main toolbar and in slide mode.
 */
export const ContentFilters = observer(() => {
  const { fileStore, uiStore } = useStore();

  const handleUntaggedClick = useCallback((e: React.MouseEvent) => {
    if (!e.ctrlKey) {
      fileStore.fetchUntaggedFiles();
      return;
    }
    // With ctrl key pressed, either add/remove an Untagged criteria based on whether it's already there
    const maybeUntaggedCrit = uiStore.searchCriteriaList.find(
      (crit) => crit instanceof ClientTagSearchCriteria && !crit.value,
    );

    if (maybeUntaggedCrit) {
      uiStore.removeSearchCriteria(maybeUntaggedCrit);
    } else {
      uiStore.addSearchCriteria(new ClientTagSearchCriteria(undefined, 'tags'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <ToolbarButton
        isCollapsible={false}
        text={fileStore.numTotalFiles}
        icon={IconSet.MEDIA}
        onClick={() => fileStore.fetchAllFiles()}
        pressed={fileStore.showsAllContent}
        tooltip={TooltipInfo.AllImages}
      />
      <ToolbarButton
        isCollapsible={false}
        text={fileStore.numUntaggedFiles}
        icon={IconSet.TAG_BLANCO}
        onClick={handleUntaggedClick}
        pressed={fileStore.showsUntaggedContent}
        tooltip={TooltipInfo.Untagged}
      />
      {fileStore.numMissingFiles > 0 && (
        <ToolbarButton
          isCollapsible={false}
          text={fileStore.numMissingFiles}
          icon={IconSet.WARNING_FILL}
          onClick={() => fileStore.fetchMissingFiles()}
          pressed={fileStore.showsMissingContent}
          tooltip={TooltipInfo.Missing}
        />
      )}
    </>
  );
});
