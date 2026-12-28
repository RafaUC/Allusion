import { getThumbnailPath } from 'common/fs';

import type { FileDTO } from '../../api/file';
import type ImageLoader from './ImageLoader';

type GroupThumbnailLoader = Pick<ImageLoader, 'needsThumbnail' | 'ensureThumbnailForFile'>;

export function getGroupThumbnailPath(
  file: FileDTO,
  imageLoader: GroupThumbnailLoader,
  thumbnailDirectory: string,
): string {
  return imageLoader.needsThumbnail(file)
    ? getThumbnailPath(file.absolutePath, thumbnailDirectory)
    : file.absolutePath;
}

export async function resolveGroupThumbnail(
  file: FileDTO,
  imageLoader: GroupThumbnailLoader,
  thumbnailDirectory: string,
  currentThumbnailPath: string,
  onThumbnailPathUpdate: (thumbnailPath: string) => void,
): Promise<string> {
  const thumbnailPath = getGroupThumbnailPath(file, imageLoader, thumbnailDirectory);
  if (thumbnailPath === file.absolutePath) {
    return thumbnailPath;
  }

  const resolvedPath = await imageLoader.ensureThumbnailForFile(
    file,
    thumbnailPath,
    onThumbnailPathUpdate,
  );
  return currentThumbnailPath.startsWith(`${resolvedPath}?`) ? currentThumbnailPath : resolvedPath;
}
