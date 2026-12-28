import { FileDTO } from '../src/api/file';
import { getGroupThumbnailPath, resolveGroupThumbnail } from '../src/frontend/image/groupThumbnail';
import type ImageLoader from '../src/frontend/image/ImageLoader';

function createFile(overrides: Partial<FileDTO> = {}): FileDTO {
  return {
    id: 'file-1',
    ino: 'ino-1',
    locationId: 'location-1',
    relativePath: 'image.jpg',
    absolutePath: 'C:/images/image.jpg',
    tags: [],
    tagSorting: 'insertion',
    extraProperties: {},
    dateAdded: new Date(1),
    dateModified: new Date(1),
    dateModifiedOS: new Date(1),
    dateLastIndexed: new Date(1),
    name: 'image.jpg',
    extension: 'jpg',
    size: 10,
    width: 100,
    height: 100,
    dateCreated: new Date(1),
    ...overrides,
  };
}

describe('Groups file-row thumbnail contract', () => {
  it('should resolve and publish a thumbnail path using a plain file DTO', async () => {
    const file = createFile({ extension: 'mp4' });
    const updates: string[] = [];
    const imageLoader: Pick<ImageLoader, 'needsThumbnail' | 'ensureThumbnailForFile'> = {
      needsThumbnail: jest.fn(() => true),
      ensureThumbnailForFile: jest.fn(async (_file, thumbnailPath, updatePath) => {
        updatePath(thumbnailPath);
        return thumbnailPath;
      }),
    };
    const targetPath = getGroupThumbnailPath(file, imageLoader, 'C:/thumbs');

    const resolvedPath = await resolveGroupThumbnail(
      file,
      imageLoader,
      'C:/thumbs',
      targetPath,
      (thumbnailPath) => updates.push(thumbnailPath),
    );

    expect(resolvedPath).toBe(targetPath);
    expect(imageLoader.ensureThumbnailForFile).toHaveBeenCalledWith(
      file,
      targetPath,
      expect.any(Function),
    );
    expect(updates).toEqual([targetPath]);
    expect(file).not.toHaveProperty('setThumbnailPath');
    expect(file.extension).toBe('mp4');
  });

  it('should use the source path directly when the file does not need a generated thumbnail', async () => {
    const file = createFile();
    const imageLoader: Pick<ImageLoader, 'needsThumbnail' | 'ensureThumbnailForFile'> = {
      needsThumbnail: jest.fn(() => false),
      ensureThumbnailForFile: jest.fn(),
    };

    const resolvedPath = await resolveGroupThumbnail(
      file,
      imageLoader,
      'C:/thumbs',
      file.absolutePath,
      jest.fn(),
    );

    expect(resolvedPath).toBe(file.absolutePath);
    expect(imageLoader.ensureThumbnailForFile).not.toHaveBeenCalled();
  });
});
