import { ClientFile } from '../../entities/File';
import { ThumbnailSize } from '../../stores/UiStore';

export type ContentRect = { width: number; height: number };

export interface GalleryProps {
  contentRect: ContentRect;
  /** The index of the currently selected image, or the "last selected" image when a range is selected */
  lastSelectionIndex: React.MutableRefObject<number | undefined>;
  select: (file: ClientFile | undefined, selectAdditive: boolean, selectRange: boolean) => void;
}

/**
 * Whether a keyboard event comes from a text field, where Home/End should move
 * the caret instead. Uses element properties instead of `instanceof` because
 * events from floating panel documents belong to another JS realm.
 */
export function isTextFieldEvent(e: KeyboardEvent): boolean {
  const target = e.target as Partial<HTMLElement> | null;
  return (
    target !== null &&
    typeof target.tagName === 'string' &&
    (target.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

const PADDING = 8;
const CELL_SIZE_SMALL = 160 + PADDING;
const CELL_SIZE_MEDIUM = 240 + PADDING;
const CELL_SIZE_LARGE = 320 + PADDING;

export function getThumbnailSize(sizeType: ThumbnailSize) {
  if (typeof sizeType === 'number') {
    return sizeType;
  }
  if (sizeType === 'small') {
    return CELL_SIZE_SMALL;
  } else if (sizeType === 'medium') {
    return CELL_SIZE_MEDIUM;
  }
  return CELL_SIZE_LARGE;
}
