import { observer } from 'mobx-react-lite';
import React, { useState } from 'react';

import { encodeFilePath } from 'common/fs';
import type { FileDTO } from 'src/api/file';
import { useStore } from '../contexts/StoreContext';
import { usePromise } from '../hooks/usePromise';
import { getGroupThumbnailPath, resolveGroupThumbnail } from '../image/groupThumbnail';

interface GroupFileThumbnailProps {
  file: FileDTO;
}

const GroupFileThumbnail = observer(({ file }: GroupFileThumbnailProps) => {
  const { imageLoader, uiStore } = useStore();
  const thumbnailDirectory = uiStore.thumbnailDirectory;
  const pathKey = `${file.id}:${file.absolutePath}:${thumbnailDirectory}`;
  const initialPath = getGroupThumbnailPath(file, imageLoader, thumbnailDirectory);
  const [thumbnailState, setThumbnailState] = useState<{ key: string; path: string }>();
  const thumbnailPath = thumbnailState?.key === pathKey ? thumbnailState.path : initialPath;

  const imageSource = usePromise(
    file,
    imageLoader,
    thumbnailDirectory,
    thumbnailPath,
    pathKey,
    async (file, imageLoader, thumbnailDirectory, thumbnailPath, pathKey) =>
      resolveGroupThumbnail(file, imageLoader, thumbnailDirectory, thumbnailPath, (path) => {
        setThumbnailState({ key: pathKey, path: `${path}?v=${Date.now()}` });
      }),
  );

  if (imageSource.tag !== 'ready') {
    return <span className="image-loading" />;
  }
  if ('err' in imageSource.value) {
    return <span className="image-error" />;
  }

  return <img alt="" data-file-id={file.id} src={encodeFilePath(imageSource.value.ok)} />;
});

export default GroupFileThumbnail;
