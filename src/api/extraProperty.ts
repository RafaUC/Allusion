import { ID } from './id';

export enum ExtraPropertyType {
  text = 'text',
  number = 'number',
  //timestamp = 'timestamp',
}

//ToDo: Only support number and string for now, more types could be added in the future.
export type ExtraPropertyValue = number | string;

export type ExtraProperties = { [id: ID]: ExtraPropertyValue };

export type GroupFileRankUpdate = {
  fileId: ID;
  rank: number | null; // null indicates removal of the rank for this file within the group
};

export type GroupFileRankOptions = {
  /** Insert dropped files before existing members, or preserve an explicitly entered rank. */
  collisionMode?: 'insert' | 'preserve';
};

// ToDo: Add an "exifTag" property to specify the corresponding EXIF tag each custom ExtraProperty targets.
// This property should be made unique in Dexie to avoid duplicate mappings.
// Additionally, define a set of default extraProperties.
//
// Currently, all extraProperties are written to a custom XMP tag: 'XMP-xmp:ExtraProperties'.
// This tag stores a stringified object representing each extraProperty and its value assigned to a file.
export type ExtraPropertyDTO = {
  id: ID;
  type: ExtraPropertyType;
  name: string;
  dateAdded: Date;
  isGroup?: boolean;
};

export function normalizeExtraPropertyDTO(extraProperty: ExtraPropertyDTO): ExtraPropertyDTO {
  return {
    ...extraProperty,
    isGroup: extraProperty.type === ExtraPropertyType.number && extraProperty.isGroup === true,
  };
}

export function detectExtraPropertyType(value: any): ExtraPropertyType | undefined {
  switch (typeof value) {
    case 'string':
      return ExtraPropertyType.text;
    case 'number':
      return ExtraPropertyType.number;
    default:
      return undefined;
  }
}

export function getExtraPropertyDefaultValue(type: ExtraPropertyType): ExtraPropertyValue {
  switch (type) {
    case ExtraPropertyType.number:
      return 0;
    case ExtraPropertyType.text:
      return '';
    default:
      throw new Error(`Unsupported type: ${type}`);
  }
}
