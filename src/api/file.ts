import { ID } from './id';
import { ExtraProperties } from './extraProperty';

export type FileStats = {
  absolutePath: string;
  /** When file was last modified on disk */
  dateModified: Date;
  /** When file was created on disk */
  dateCreated: Date;
  /** Current size of the file in bytes */
  size: number;
  /** A unique identifier of the file created by the OS, stays identical even when renaming/moving files */
  ino: string;
};

export type FileDTO = {
  id: ID;
  /** Identifier for a file that persists after renaming/moving (retrieved from fs.Stats.ino) */
  ino: string;
  locationId: ID;
  /** Path relative to Location */
  relativePath: string;
  absolutePath: string;
  tags: ID[];
  tagSorting: FILE_TAGS_SORTING_TYPE;
  /** Number of explicitly assigned tags (excludes location tags) */
  tagCount: number;
  extraProperties: ExtraProperties;
  /** When the file was imported into Allusion */
  dateAdded: Date;
  /** When the file was modified in Allusion, not related to OS modified date */
  dateModified: Date;
  /** Original OS dateModified for checking when searching for overwritten files
   * If the system's modified date is not the same, it means the file has been overwritten or another file with the same name
   * overwritten in place of the previous one, and the thumbnail and metadata needs to be updated.
   */
  dateModifiedOS: Date;
  /**
   * When the file was last indexed in Allusion: concerning the metadata and thumbnail.
   * If the system's modified date of the file exceeds this date, those properties shoudld be re-initialized
   **/
  dateLastIndexed: Date;

  /** Duplicate data; also exists as part of the absolutePath. Used for DB queries */
  name: string;
  /** in lowercase, without the dot */
  extension: IMG_EXTENSIONS_TYPE;
  /** Size in bytes */
  size: number;
  width: number;
  height: number;
  /** Date when this file was created (from the OS, not related to Allusion) */
  dateCreated: Date;
};

export const IMG_EXTENSIONS = [
  'gif',
  'png',
  'apng',
  'jpg',
  'jpeg',
  'jfif',
  'webp',
  'avif',
  'tif',
  'tiff',
  'bmp',
  'ico',
  'svg',
  'psd',
  'kra',

  // 'xcf', // Gimp
  'exr', // OpenEXR
  'jxl', // JPEG XL
  // 'raw', there are many RAW file extensions :( https://fileinfo.com/filetypes/camera_raw
  // 'avif',
  // 'heic', // not supported by Sharp out of the box https://github.com/lovell/sharp/issues/2871
  // TODO: 'blend', raw, etc.?
  'mp4',
  'webm',
  'ogg',
] as const;
export type IMG_EXTENSIONS_TYPE = (typeof IMG_EXTENSIONS)[number];

export const FILE_TAGS_SORTING = ['insertion', 'hierarchy'] as const;
export type FILE_TAGS_SORTING_TYPE = (typeof FILE_TAGS_SORTING)[number];
