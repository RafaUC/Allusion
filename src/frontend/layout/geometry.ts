/**
 * App re-exports of the dock widget's presentation geometry.
 *
 * The implementation lives in `widgets/dock/geometry`; this module keeps the
 * historical `layout/geometry` import path stable for app code and tests.
 */
export type { Rect, SplitSpec } from '../../../widgets/dock/geometry';
export {
  clamp,
  DEFAULT_FLOAT_SIZE,
  getFloatingBounds,
  MIN_SPLIT_RATIO,
  normalizePaneGrow,
  normalizeSizes,
  pointInRect,
  splitSpecForMode,
} from '../../../widgets/dock/geometry';
