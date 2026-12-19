import { shift, flip, Placement, Strategy } from '@floating-ui/core';
// `usePopover` is shared by DOM popovers, menus and context menus inside each
// window's own document.
import { useFloating } from '@floating-ui/react-dom';

import { usePanelDocument } from 'src/frontend/contexts/PanelDocumentContext';

export function usePopover(
  placement?: Placement,
  fallbackPlacements?: Placement[],
  strat: Strategy = 'fixed',
) {
  // Popovers may be rendered inside a float or dialog document; clamping must
  // use that document's viewport, never the main window's body.
  const ownerDocument = usePanelDocument();
  const { x, y, reference, floating, strategy, update } = useFloating({
    placement,
    // Fixed by default so a popover escapes scrollable panel/editor overflow
    // without a per-component workaround; coordinates still use the owning
    // document viewport.
    strategy: strat,
    middleware: [
      flip({ fallbackPlacements }),
      shift({ boundary: ownerDocument.body, crossAxis: true, padding: 8 }),
    ],
  });
  return {
    style: {
      position: strategy,
      top: 0,
      left: 0,
      transform: `translate(${Math.round(x ?? 0.0)}px,${Math.round(y ?? 0.0)}px)`,
    },
    reference,
    floating,
    update,
  };
}
