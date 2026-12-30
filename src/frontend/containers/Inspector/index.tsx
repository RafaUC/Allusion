import React, { useCallback, useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { shell } from 'electron';

import { formatDateTime, humanFileSize } from 'common/fmt';
import { IconButton, IconSet } from 'widgets';
import { useStore } from '../../contexts/StoreContext';
import { Thumbnail } from '../ContentView/GalleryItem';

const FILE_DETAILS_COLLAPSED_KEY = 'inspector-file-details-collapsed';

interface InspectorProps {
  /** Presence is driven by the dock layout instead of the legacy UiStore flags. */
  dockMode?: boolean;
}

const Inspector = observer(({ dockMode = false }: InspectorProps) => {
  const { uiStore, fileStore, layoutStore } = useStore();
  const [isFileDetailsCollapsed, setIsFileDetailsCollapsed] = useState(
    () => localStorage.getItem(FILE_DETAILS_COLLAPSED_KEY) === 'true',
  );
  const toggleFileDetails = useCallback(
    () => setIsFileDetailsCollapsed((collapsed) => !collapsed),
    [],
  );
  useEffect(() => {
    localStorage.setItem(FILE_DETAILS_COLLAPSED_KEY, String(isFileDetailsCollapsed));
  }, [isFileDetailsCollapsed]);

  if (
    uiStore.firstItemIndex >= fileStore.fileList.length ||
    (!dockMode && !layoutStore.isPanelOpen('inspector'))
  ) {
    return (
      <aside id="inspector" className="inspector">
        <Placeholder />
      </aside>
    );
  }

  const first = uiStore.focusedFile;
  const path = first ? first.absolutePath : '...';

  return (
    <aside id="inspector" className="inspector multi-scroll">
      {!uiStore.isSlideMode && first && (
        <section className="thumbnail-resize-wrapper">
          <Thumbnail
            file={first}
            mounted={true}
            forceNoThumbnail={true}
            galleryVideoPlaybackMode="auto"
          />
        </section>
      )}
      <section>
        <header>
          <h2>Path to file</h2>
        </header>
        <div className="input-file">
          <input readOnly className="input input-file-value" value={path} />
          <IconButton
            icon={IconSet.FOLDER_CLOSE}
            onClick={() => shell.showItemInFolder(path)}
            text="Open in file explorer"
          />
        </div>
      </section>
      {first && (
        <section>
          <header>
            <h2>
              <button
                type="button"
                className="inspector-section-toggle"
                aria-expanded={!isFileDetailsCollapsed}
                onClick={toggleFileDetails}
              >
                File details
                <span
                  className="dock-collapse__icon inspector-section-toggle-icon"
                  style={{ transform: isFileDetailsCollapsed ? undefined : 'rotate(90deg)' }}
                  aria-hidden="true"
                >
                  {IconSet.SMALL_ARROW_RIGHT}
                </span>
              </button>
            </h2>
          </header>
          {!isFileDetailsCollapsed && (
            <div className="file-info-grid">
              <div className="file-info-row">
                <span className="file-info-name">Filename</span>
                <span className="file-info-value">{first.name}</span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Type</span>
                <span className="file-info-value">{first.extension.toUpperCase()}</span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Tag count</span>
                <span className="file-info-value">{first.tagCount}</span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Dimensions</span>
                <span className="file-info-value">
                  {`${first.width || '?'} x ${first.height || '?'}`}
                </span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Size</span>
                <span className="file-info-value">{humanFileSize(first.size)}</span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Modified</span>
                <span className="file-info-value">{formatDateTime(first.dateModified)}</span>
              </div>
              <div className="file-info-row">
                <span className="file-info-name">Added</span>
                <span className="file-info-value">{formatDateTime(first.dateAdded)}</span>
              </div>
            </div>
          )}
        </section>
      )}
    </aside>
  );
});

export default Inspector;

const Placeholder = () => {
  return (
    <section style={{ overflow: 'hidden' }}>
      <header>
        <h2>No image selected</h2>
      </header>
    </section>
  );
};
