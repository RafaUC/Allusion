import { Observer, observer } from 'mobx-react-lite';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MarkdownRenderer } from 'src/frontend/components/MarkdownRenderer';
import { useStore } from 'src/frontend/contexts/StoreContext';
import {
  RemoteMarkdownTooltipState,
  remoteTooltipState,
  requestRemoteTooltipClose,
  setRemoteTooltipHovered,
} from 'src/frontend/layout/remoteTooltip';
import { getMarkdownTooltipLimits } from './tooltipSizing';

/**
 * Renders a markdown tooltip in the main window when its anchor lives in a
 * small floating panel and the content cannot fit inside the panel's own
 * window. The fallback is placed beside the floating panel window (right,
 * left, bottom or top whichever has room) so it never overlaps or hides behind
 * the panel. Lifecycle ownership stays with the float's TooltipLayer; this
 * surface only displays the shared state, keeps the tooltip alive while
 * hovered for text selection, and reports Escape / "Open full view" back.
 */
export const RemoteMarkdownTooltip = observer(() => {
  const remote = remoteTooltipState.get();
  if (remote === null) {
    return null;
  }
  return <RemoteMarkdownTooltipSurface key={remote.id} remote={remote} />;
});

interface SideRegion {
  side: 'right' | 'left' | 'bottom' | 'top';
  x: number;
  y: number;
  width: number;
  height: number;
}

const EDGE_PADDING = 8;
const PANEL_GAP = 8;

const RemoteMarkdownTooltipSurface = ({ remote }: { remote: RemoteMarkdownTooltipState }) => {
  const { uiStore } = useStore();
  const [canPromote, setCanPromote] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [tooltipSize, setTooltipSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const contentElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (element === null) {
      return;
    }
    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      setTooltipSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height },
      );
    };
    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(element);
    return () => resizeObserver.disconnect();
  }, [remote.id, remote.content]);

  useEffect(() => {
    const element = contentElRef.current;
    if (element === null) {
      return;
    }
    let cancelled = false;
    let frame = 0;
    const measure = () => {
      if (cancelled) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (cancelled || contentElRef.current === null) {
          return;
        }
        const el = contentElRef.current;
        const overflows =
          el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
        setCanPromote((previous) => (previous === overflows ? previous : overflows));
      });
    };
    measure();
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(element);
    const inner = element.firstElementChild;
    if (inner !== null) {
      resizeObserver.observe(inner);
    }
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
    element.addEventListener('load', measure, true);
    window.addEventListener('resize', measure);
    document.fonts.ready.then(() => {
      if (!cancelled) {
        measure();
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      element.removeEventListener('load', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [remote.id, remote.content]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        requestRemoteTooltipClose(remote.id);
      }
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => {
      document.removeEventListener('keydown', handleEscape, true);
      setRemoteTooltipHovered(remote.id, false);
    };
  }, [remote.id]);

  const handlePromote = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    uiStore.openMarkdownDetail(remote.content, remote.title || 'Details', remote.ownerToken);
    requestRemoteTooltipClose(remote.id);
  };

  const { width: viewWidth, height: viewHeight } = viewport;
  const limits = getMarkdownTooltipLimits(document);
  const desiredMaxWidth = Math.max(
    120,
    Math.min(viewWidth * limits.width.factor, limits.width.maxPx),
  );
  const desiredMaxHeight = Math.max(
    100,
    Math.min(viewHeight * limits.height.factor, limits.height.maxPx),
  );
  const panel = remote.panelRect ?? {
    x: viewWidth / 2,
    y: viewHeight / 2,
    width: 0,
    height: 0,
  };

  // Four regions around the floating panel, clipped to the main viewport.
  const rightX = Math.max(EDGE_PADDING, panel.x + panel.width + PANEL_GAP);
  const leftMaxX = Math.min(viewWidth - EDGE_PADDING, panel.x - PANEL_GAP);
  const bottomY = Math.max(EDGE_PADDING, panel.y + panel.height + PANEL_GAP);
  const topMaxY = Math.min(viewHeight - EDGE_PADDING, panel.y - PANEL_GAP);
  const regions: SideRegion[] = [
    {
      side: 'right',
      x: rightX,
      y: EDGE_PADDING,
      width: Math.max(0, viewWidth - EDGE_PADDING - rightX),
      height: Math.max(0, viewHeight - EDGE_PADDING * 2),
    },
    {
      side: 'left',
      x: EDGE_PADDING,
      y: EDGE_PADDING,
      width: Math.max(0, leftMaxX - EDGE_PADDING),
      height: Math.max(0, viewHeight - EDGE_PADDING * 2),
    },
    {
      side: 'bottom',
      x: EDGE_PADDING,
      y: bottomY,
      width: Math.max(0, viewWidth - EDGE_PADDING * 2),
      height: Math.max(0, viewHeight - EDGE_PADDING - bottomY),
    },
    {
      side: 'top',
      x: EDGE_PADDING,
      y: EDGE_PADDING,
      width: Math.max(0, viewWidth - EDGE_PADDING * 2),
      height: Math.max(0, topMaxY - EDGE_PADDING),
    },
  ];
  // Prefer the side with the largest usable area for the tooltip so it stays
  // beside the panel and never under/over it.
  const region = regions.reduce((best, candidate) => {
    const bestArea =
      Math.min(desiredMaxWidth, best.width) * Math.min(desiredMaxHeight, best.height);
    const candidateArea =
      Math.min(desiredMaxWidth, candidate.width) * Math.min(desiredMaxHeight, candidate.height);
    return candidateArea > bestArea ? candidate : best;
  });
  const maxWidth = Math.max(1, Math.min(desiredMaxWidth, region.width));
  const maxHeight = Math.max(1, Math.min(desiredMaxHeight, region.height));
  const measuredWidth = tooltipSize.width > 0 ? Math.min(tooltipSize.width, maxWidth) : maxWidth;
  const measuredHeight =
    tooltipSize.height > 0 ? Math.min(tooltipSize.height, maxHeight) : maxHeight;
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), Math.max(min, max));
  let left = region.x;
  let top = region.y;
  if (region.side === 'right') {
    left = region.x;
    top = clamp(panel.y, EDGE_PADDING, viewHeight - EDGE_PADDING - measuredHeight);
  } else if (region.side === 'left') {
    left = region.x + region.width - measuredWidth;
    top = clamp(panel.y, EDGE_PADDING, viewHeight - EDGE_PADDING - measuredHeight);
  } else if (region.side === 'bottom') {
    left = clamp(panel.x, EDGE_PADDING, viewWidth - EDGE_PADDING - measuredWidth);
    top = region.y;
  } else {
    left = clamp(panel.x, EDGE_PADDING, viewWidth - EDGE_PADDING - measuredWidth);
    top = region.y + region.height - measuredHeight;
  }

  return (
    <div
      ref={rootRef}
      className="tooltip-surface tooltip-surface--remote"
      style={{
        position: 'fixed',
        left,
        top,
        maxWidth,
        maxHeight,
        visibility: tooltipSize.width > 0 ? 'visible' : 'hidden',
      }}
      role="tooltip"
      aria-label={remote.title || 'Details'}
      data-popover
      data-open={true}
      data-remote-tooltip="true"
      data-remote-placement={region.side}
      onMouseEnter={() => setRemoteTooltipHovered(remote.id, true)}
      onMouseLeave={() => setRemoteTooltipHovered(remote.id, false)}
    >
      <div ref={contentElRef} className="tooltip-content">
        <Observer>
          {() => (
            <MarkdownRenderer
              className={remote.kind}
              content={remote.content}
              zoom={uiStore.markdownTooltipZoomFactor}
            />
          )}
        </Observer>
      </div>
      {canPromote && (
        <div className="tooltip-promote-footer">
          <button
            type="button"
            className="btn-minimal tooltip-promote-button"
            aria-label="Open full view"
            onClick={handlePromote}
          >
            Open full view
          </button>
        </div>
      )}
    </div>
  );
};
