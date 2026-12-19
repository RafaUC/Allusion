import React from 'react';
import { cx } from 'widgets/utility';

import { LAYER_Z_INDEX, type LayerName } from '../layout/layers';

export interface DockLayerProps extends React.HTMLAttributes<HTMLDivElement> {
  /** The stacking token assigned to this portal layer. */
  layer: LayerName;
}

/**
 * One deterministic portal layer inside a document. The z-index always comes
 * from `layers.ts`; the `data-layer` attribute makes the active stacking order
 * observable in the DOM during verification.
 */
export const DockLayer = ({ layer, className, style, children, ...props }: DockLayerProps) => (
  <div
    {...props}
    data-layer={layer}
    className={cx('dock-layer', `dock-layer--${layer}`, className)}
    style={{ zIndex: LAYER_Z_INDEX[layer], ...style }}
  >
    {children}
  </div>
);

export default DockLayer;
